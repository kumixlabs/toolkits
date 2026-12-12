#!/usr/bin/env node

import { access, readFile } from "node:fs/promises";
import { basename, dirname, extname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { glob } from "glob";
import { z } from "zod";

const __dirname = dirname(fileURLToPath(import.meta.url));
// Repo root (three levels up from packages/mcp/dist|src). Used as the `cwd` for
// glob so that ignore patterns are matched against project-relative paths
// (glob does not match ignore patterns against absolute paths reliably).
const PACKAGES_ROOT = resolve(__dirname, "..", "..", "..");

// Directories to never scan when looking for package.json or source files.
const SCAN_IGNORE = ["**/node_modules/**", "**/dist/**"];

// Read this package's version at startup so the advertised server version
// stays in sync with package.json (avoids drift between the two). Reading the
// file at runtime keeps it outside `rootDir`/tsc's source graph.
let SERVER_VERSION = "0.0.0";
try {
  const pkgJsonPath = resolve(__dirname, "..", "package.json");
  const pkgJson = JSON.parse(await readFile(pkgJsonPath, "utf-8"));
  if (typeof pkgJson.version === "string") SERVER_VERSION = pkgJson.version;
} catch {
  // keep default
}

// Package information cache
interface PackageInfo {
  name: string;
  version: string;
  description: string;
  main: string;
  exports: string[];
  dependencies: Record<string, string>;
  devDependencies: Record<string, string>;
  srcDir: string | null;
  packageDir: string;
  componentFiles: string[];
  category: string;
}

interface ComponentInfo {
  name: string;
  package: string;
  path: string;
}

const packages = new Map<string, PackageInfo>();
const components = new Map<string, ComponentInfo>();

class KumixToolkitsMCPServer {
  private async loadPackageInfo(): Promise<void> {
    try {
      // Scan the repo's packages/ directory. Using a relative pattern with
      // `cwd` is required: glob's `ignore` patterns are matched against
      // project-relative paths, so absolute patterns would let node_modules
      // and dist sneak back in.
      const packageDirs = await glob("packages/**/package.json", {
        cwd: PACKAGES_ROOT,
        windowsPathsNoEscape: true,
        ignore: SCAN_IGNORE,
      });

      for (const relativePackageDir of packageDirs.map((p) => dirname(p))) {
        const packageDir = resolve(PACKAGES_ROOT, relativePackageDir);
        const packageJsonPath = join(packageDir, "package.json");

        try {
          const packageJsonContent = await readFile(packageJsonPath, "utf-8");
          const packageJson = JSON.parse(packageJsonContent);

          if (packageJson.name?.startsWith("@kumix/") && packageJson.name !== "@kumix/mcp") {
            // Check if package has src directory
            const srcDir = join(packageDir, "src");
            const hasSrcDir = await access(srcDir).then(
              () => true,
              () => false,
            );
            let componentFiles: string[] = [];

            if (hasSrcDir) {
              // Relative pattern + cwd so the ignore patterns apply.
              const relativeSrc = relative(PACKAGES_ROOT, srcDir).replace(/\\/g, "/");
              const componentFileRel = await glob(`${relativeSrc}/**/*.{ts,tsx}`, {
                cwd: PACKAGES_ROOT,
                windowsPathsNoEscape: true,
                ignore: ["**/*.test.ts", "**/*.test.tsx", ...SCAN_IGNORE],
              });
              componentFiles = componentFileRel.map((p) => resolve(PACKAGES_ROOT, p));
            }

            // Extract exported components/members from package.json exports
            const exportEntries = Object.keys(packageJson.exports || {})
              .filter((key) => key !== "./package.json")
              .map((key) => key.replace("./", ""));

            const packageInfo: PackageInfo = {
              name: packageJson.name,
              version: packageJson.version,
              description: packageJson.description,
              main: packageJson.main,
              exports: exportEntries,
              dependencies: packageJson.dependencies || {},
              devDependencies: packageJson.devDependencies || {},
              srcDir: hasSrcDir ? srcDir : null,
              packageDir, // Store package root directory
              componentFiles,
              category: this.getPackageCategory(packageJson.name),
            };

            packages.set(packageJson.name, packageInfo);

            // Index components only if src directory exists
            if (hasSrcDir) {
              for (const componentFile of componentFiles) {
                const componentName = basename(componentFile, extname(componentFile));
                const relativePath = relative(srcDir, componentFile).replace(/\\/g, "/");

                // Key = pkg/path; basename alone collides across packages (every pkg has index.ts).
                components.set(`${packageJson.name}/${relativePath}`, {
                  name: componentName,
                  package: packageJson.name,
                  path: relativePath,
                });
              }
            }
          }
        } catch (error) {
          console.error(`[mcp] failed to read ${packageJsonPath}:`, error);
        }
      }
    } catch (error) {
      console.error("Error loading package info:", error);
    }
  }

  private getPackageCategory(packageName: string): string {
    if (packageName.includes("email")) return "email";
    if (packageName.includes("storage")) return "storage";
    if (packageName.includes("utils")) return "utils";
    return "other";
  }

  async listPackages(category: string = "all") {
    if (packages.size === 0) {
      await this.loadPackageInfo();
    }

    let filteredPackages = Array.from(packages.values());

    if (category !== "all") {
      filteredPackages = filteredPackages.filter((pkg) => pkg.category === category);
    }

    return {
      content: [
        {
          type: "text" as const,
          text: JSON.stringify(
            {
              packages: filteredPackages.map((pkg) => ({
                name: pkg.name,
                version: pkg.version,
                description: pkg.description,
                category: pkg.category,
                exportsCount: pkg.exports.length,
              })),
              total: filteredPackages.length,
            },
            null,
            2,
          ),
        },
      ],
    };
  }

  async getPackageInfo(packageName: string) {
    if (packages.size === 0) {
      await this.loadPackageInfo();
    }

    const pkg = packages.get(packageName);
    if (!pkg) {
      return {
        isError: true,
        content: [
          {
            type: "text" as const,
            text: JSON.stringify(
              {
                error: `Package ${packageName} not found`,
                availablePackages: Array.from(packages.keys()),
              },
              null,
              2,
            ),
          },
        ],
      };
    }

    // Strip filesystem-absolute fields before returning to the client.
    const { packageDir, srcDir, componentFiles, ...safeInfo } = pkg;
    return {
      content: [
        {
          type: "text" as const,
          text: JSON.stringify(safeInfo, null, 2),
        },
      ],
    };
  }

  async findComponent(componentName: string, packageFilter?: string) {
    if (packages.size === 0) {
      await this.loadPackageInfo();
    }

    let matchingComponents = Array.from(components.values()).filter((comp) =>
      comp.name.toLowerCase().includes(componentName.toLowerCase()),
    );

    if (packageFilter) {
      matchingComponents = matchingComponents.filter((comp) =>
        comp.package.includes(packageFilter),
      );
    }

    return {
      content: [
        {
          type: "text" as const,
          text: JSON.stringify(
            {
              components: matchingComponents,
              total: matchingComponents.length,
            },
            null,
            2,
          ),
        },
      ],
    };
  }

  async readComponentCode(packageName: string, componentPath: string) {
    if (packages.size === 0) {
      await this.loadPackageInfo();
    }

    const pkg = packages.get(packageName);
    if (!pkg) {
      return {
        isError: true,
        content: [
          {
            type: "text" as const,
            text: JSON.stringify(
              {
                error: `Package ${packageName} not found`,
              },
              null,
              2,
            ),
          },
        ],
      };
    }

    // Resolve the requested path and ensure it stays inside the package directory.
    // Without this, a caller could request "../../.env" or similar to read files
    // outside the intended scope (path traversal).
    const baseDir = pkg.srcDir ?? pkg.packageDir;
    const packageRoot = resolve(pkg.packageDir);
    const resolvedPath = resolve(baseDir, componentPath);

    // Restrict to safe source extensions so this tool can't be used to read
    // arbitrary files (package.json, .env, lock files, etc.).
    const allowedExtensions = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"]);
    if (!allowedExtensions.has(extname(resolvedPath).toLowerCase())) {
      return {
        isError: true,
        content: [
          {
            type: "text" as const,
            text: JSON.stringify(
              {
                error: `Unsupported file type. Allowed extensions: ${[...allowedExtensions].join(", ")}`,
                package: packageName,
                component: componentPath,
              },
              null,
              2,
            ),
          },
        ],
      };
    }

    if (resolvedPath !== packageRoot && !resolvedPath.startsWith(`${packageRoot}${sep}`)) {
      return {
        isError: true,
        content: [
          {
            type: "text" as const,
            text: JSON.stringify(
              {
                error: `Component path escapes package directory: ${componentPath}`,
                package: packageName,
              },
              null,
              2,
            ),
          },
        ],
      };
    }

    try {
      const code = await readFile(resolvedPath, "utf-8");

      return {
        content: [
          {
            type: "text" as const,
            text: JSON.stringify(
              {
                package: packageName,
                component: componentPath,
                code,
              },
              null,
              2,
            ),
          },
        ],
      };
    } catch (error) {
      console.error(`[mcp] read_component_code failed for ${packageName}/${componentPath}:`, error);
      return {
        isError: true,
        content: [
          {
            type: "text" as const,
            text: JSON.stringify(
              {
                error: `Component file not found: ${componentPath}`,
                package: packageName,
              },
              null,
              2,
            ),
          },
        ],
      };
    }
  }

  async getUsageExample(packageName: string, componentName?: string) {
    if (packages.size === 0) {
      await this.loadPackageInfo();
    }

    const pkg = packages.get(packageName);
    if (!pkg) {
      return {
        isError: true,
        content: [
          {
            type: "text" as const,
            text: JSON.stringify(
              {
                error: `Package ${packageName} not found`,
              },
              null,
              2,
            ),
          },
        ],
      };
    }

    // Try to find README or examples
    const readmePath = join(pkg.packageDir, "README.md");

    try {
      const readme = await readFile(readmePath, "utf-8");

      return {
        content: [
          {
            type: "text" as const,
            text: JSON.stringify(
              {
                package: packageName,
                component: componentName,
                readme,
                note: componentName
                  ? `Specific examples for ${componentName} not found. Showing package README.`
                  : "Package README and usage examples",
              },
              null,
              2,
            ),
          },
        ],
      };
    } catch {
      // No README — fall back to a generated example.
      const example = this.generateUsageExample(packageName, componentName);

      return {
        content: [
          {
            type: "text" as const,
            text: JSON.stringify(
              {
                package: packageName,
                component: componentName,
                example,
                note: "Generated usage example",
              },
              null,
              2,
            ),
          },
        ],
      };
    }
  }

  private generateUsageExample(packageName: string, componentName?: string): string {
    if (packageName.includes("email")) {
      return `// Email usage example
import { createEmail } from "${packageName}";

const email = createEmail({
  provider: "resend",
  apiKey: process.env.RESEND_API_KEY!,
  from: { name: "My App", email: "noreply@myapp.com" },
});

// Plain-HTML send
await email.sendEmail({
  to: "user@example.com",
  subject: "Welcome!",
  html: "<h1>Welcome!</h1>",
});

// React template send (requires react + react-email peers)
import { renderEmailTemplate } from "${packageName}/helpers";
const html = await renderEmailTemplate(WelcomeEmail, { name: "John" });
await email.sendEmail({ to: "user@example.com", subject: "Hi", html });`;
    }

    if (packageName.includes("storage")) {
      return `// Storage usage example
import { createS3 } from "${packageName}/s3";

const storage = createS3(undefined, {
  KUMIX_S3_PROVIDER: "aws",
  KUMIX_S3_REGION: "us-east-1",
  KUMIX_S3_BUCKET: "my-bucket",
  KUMIX_S3_ACCESS_KEY_ID: process.env.AWS_ACCESS_KEY_ID!,
  KUMIX_S3_SECRET_ACCESS_KEY: process.env.AWS_SECRET_ACCESS_KEY!,
});

await storage.upload({ key: "file.txt", file: "Hello World" });
const dl = await storage.download({ key: "file.txt" });
const list = await storage.list({ prefix: "" });`;
    }

    if (packageName.includes("utils")) {
      return `// Utils usage example
import { slugify, nanoid, cuid } from "${packageName}";
import { generateJWT, hashPassword } from "${packageName}/server";

const id = nanoid();
const slug = slugify("Hello World");
const token = generateJWT({ userId: id, email: "u@x.com" }, process.env.JWT_SECRET!);
const hashed = await hashPassword("password123");`;
    }

    // Default fallback
    const importTarget = componentName ? `{ ${componentName} }` : "* as pkg";
    return `// Example usage for ${packageName}
import ${importTarget} from "${packageName}";

// See the package README for available exports and API.`;
  }
}

// Create server instance
const server = new McpServer({
  name: "Kumix Toolkits",
  version: SERVER_VERSION,
});

// Instance of our business logic
const kumixServer = new KumixToolkitsMCPServer();

// Register tools using the new API
server.registerTool(
  "list_packages",
  {
    description: "List all available Kumix toolkits packages",
    inputSchema: {
      category: z
        .enum(["email", "storage", "utils", "other", "all"])
        .default("all")
        .describe("Filter packages by category"),
    },
  },
  async ({ category }) => {
    const result = await kumixServer.listPackages(category || "all");
    return result;
  },
);

server.registerTool(
  "get_package_info",
  {
    description: "Get detailed information about a specific package",
    inputSchema: {
      package_name: z
        .string()
        .min(1, "Package name is required")
        .describe("The name of the package (e.g., @kumix/email)"),
    },
  },
  async ({ package_name }) => {
    const result = await kumixServer.getPackageInfo(package_name);
    return result;
  },
);

server.registerTool(
  "find_component",
  {
    description: "Find a specific component in the packages",
    inputSchema: {
      component_name: z
        .string()
        .min(1, "Component name is required")
        .describe("The name of the component to find"),
      package_filter: z
        .string()
        .optional()
        .describe("Optional package to search in (e.g., email, storage, utils)"),
    },
  },
  async ({ component_name, package_filter }) => {
    const result = await kumixServer.findComponent(component_name, package_filter);
    return result;
  },
);

server.registerTool(
  "read_component_code",
  {
    description: "Read the source code of a specific component",
    inputSchema: {
      package_name: z
        .string()
        .min(1, "Package name is required")
        .describe("The package containing the component"),
      component_path: z
        .string()
        .min(1, "Component path is required")
        .describe("The relative path to the component from src/"),
    },
  },
  async ({ package_name, component_path }) => {
    const result = await kumixServer.readComponentCode(package_name, component_path);
    return result;
  },
);

server.registerTool(
  "get_usage_example",
  {
    description: "Get usage examples for a package or specific component",
    inputSchema: {
      package_name: z
        .string()
        .min(1, "Package name is required")
        .describe("The package to get examples for"),
      component_name: z.string().optional().describe("Optional specific component name"),
    },
  },
  async ({ package_name, component_name }) => {
    const result = await kumixServer.getUsageExample(package_name, component_name);
    return result;
  },
);

/**
 * Smoke test mode: `node dist/index.js --test` (used by `bun run test`).
 * Loads the package index and asserts real data so a broken build,
 * missing package.json, or empty scan fails the test instead of
 * unconditionally passing.
 */
if (process.argv.includes("--test")) {
  try {
    await kumixServer.listPackages();
    if (packages.size === 0) {
      console.error("❌ MCP server test failed: no @kumix/ packages found");
      process.exit(1);
    }
    console.log(
      `✅ MCP server test passed (v${SERVER_VERSION}, ${packages.size} packages, ${components.size} components)`,
    );
    process.exit(0);
  } catch (error) {
    console.error("❌ MCP server test failed:", error);
    process.exit(1);
  }
}

/**
 * Main entry point for the Kumix Toolkits MCP Server
 *
 * This script initializes the MCP server using the official MCP SDK and
 * provides tools and resources for exploring the toolkits packages.
 */
async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("Kumix Toolkits MCP server running on stdio");
}

main().catch((error) => {
  console.error("Fatal error in main():", error);
  process.exit(1);
});
