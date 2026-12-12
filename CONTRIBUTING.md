# Contributing to Kumix Toolkits

Thank you for your interest in contributing to Kumix Toolkits! This monorepo hosts utility packages for modern SaaS development (email, storage, shared utils) built with TypeScript.

## Code of Conduct

This project and everyone participating in it is governed by our [Code of Conduct](./CODE_OF_CONDUCT.md). By participating, you are expected to uphold this code. Please report unacceptable behavior to the maintainers at **hai@kumix.io**.

## Why Contribute?

Kumix Toolkits is a community-driven collection of packages that standardize common SaaS capabilities. Your contributions help:

- Improve email templates and delivery providers
- Enhance storage abstractions and provider integrations
- Expand and refine shared utility functions
- Fix bugs, improve performance, and strengthen type-safety
- Keep documentation clear and up-to-date

## Getting Started

### Prerequisites

- [Bun](https://bun.sh) 1.4.0 or higher
- Node.js 24 or higher
- Git

### Setup

1. Fork the repository on GitHub
2. Clone your fork locally:

   ```bash
   git clone https://github.com/kumixlabs/toolkits.git
   cd toolkits
   ```
3. Install dependencies:

   ```bash
   bun install
   ```
4. Create a new branch for your changes:

   ```bash
   git checkout -b feature/your-feature-name
   ```

## Development Workflow

### Running the Project

```bash
# Run all workspaces in development mode
bun run dev

# Build all workspaces
bun run build

# Type-check all workspaces
bun run types:check

# Lint (check)
bun run lint

# Lint (auto-fix)
bun run lint:fix

# Format code
bun run format
```

### Working on a Specific Package

```bash
# Navigate to a package directory
cd packages/email        # or packages/storage, packages/utils

# Package-specific commands
bun run dev            # Development with watch mode
bun run build          # Build the package
bun run types:check    # Type-check the package
```

If the package includes environment variables, copy `.env.example` to `.env` and adjust values for local development.

## Code Style

This project uses [Biome](https://biomejs.dev/) for linting and formatting to ensure consistent code quality.

### Code Standards

- **Indentation**: 2 spaces
- **Line Width**: 100 characters
- **Quotes**: Double quotes for JavaScript/TypeScript
- **Semicolons**: Always required
- **Trailing Commas**: All
- **Arrow Parentheses**: Always

### Lint and Format

Before committing, always run:

```bash
# Lint (check)
bun run lint

# Lint (auto-fix)
bun run lint:fix

# Format only
bun run format
```

## Making Changes

### Branch Naming

Use descriptive branch names:

- `feature/add-email-template` - For new features
- `fix/s3-upload-error` - For bug fixes
- `docs/update-readme` - For documentation
- `refactor/simplify-helpers` - For refactoring

### Commit Messages

Follow [Conventional Commits](https://www.conventionalcommits.org/):

```
feat(email): add attachment support to Resend provider
fix(storage): resolve pagination cursor mismatch
docs(utils): update README with validateEmail examples
refactor(email): switch to dynamic imports for optional peers
test(utils): add SECURE capitalization tests
```

**Format**: `type(scope): description`

**Types**:

- `feat` or `feature`: New feature
- `fix`: Bug fix
- `perf`: Performance improvements
- `refactor`: Code refactoring
- `revert`: Reverting a previous commit
- `docs`: Documentation changes
- `build`: Build system changes
- `test`: Adding or updating tests
- `ci`: CI configuration changes
- `style`: Code style changes (formatting, whitespace)
- `chore`: Maintenance tasks

### Writing Code

1. **Follow existing patterns**: Look at existing code for consistency
2. **Write TypeScript**: All code should be properly typed
3. **Keep it simple**: Avoid over-engineering solutions
4. **Add comments**: Only where the code isn't self-explanatory
5. **Export cleanly**: Follow the existing export patterns in each package

### Testing

**All changes must pass the following checks** before submitting:

```bash
# Type-check all workspaces
bun run types:check

# Build to ensure no build errors
bun run build

# Lint (check)
bun run lint

# Format code
bun run format
```

Make sure:

- All TypeScript types are correct
- No build errors or warnings
- Code follows the style guide
- Existing functionality is not broken

## Submitting Changes

### Pull Request Process

1. **Update your branch** with the latest changes from main:

   ```bash
   git fetch upstream
   git rebase upstream/main
   ```

2. **Push your changes** to your fork:

   ```bash
   git push origin feature/your-feature-name
   ```

3. **Create a Pull Request** on GitHub targeting the `main` branch

4. **Fill in the PR template** with:
   - **Clear title**: Use conventional commit format (e.g., "feat(email): add invoice template")
   - **Description**: Explain what changed and why
   - **Breaking changes**: Clearly document any breaking changes
   - **Related issues**: Reference issues (e.g., "Fixes #123", "Closes #456")
   - **Screenshots/videos**: Add visual proof for UI changes
   - **Testing**: Describe how you tested the changes

5. **Wait for review**: Maintainers will review your PR and may request changes

**Keep PRs focused**: Large pull requests are harder to review. Try to keep changes focused on a single feature or fix.

### Pull Request Checklist

- [ ] Code follows the project's style guidelines
- [ ] Type-check succeeds (`bun run types:check`)
- [ ] Build succeeds (`bun run build`)
- [ ] Tests pass (`bun run test`)
- [ ] Code is properly formatted (`bun run format:check`)
- [ ] Commit messages follow conventional commits
- [ ] Documentation is updated (if needed)
- [ ] No breaking changes (or clearly documented if necessary)

## Package Development

### Adding a New Package

1. Create a new directory in `packages/`
2. Copy the structure from an existing package (`packages/email`, `packages/storage`, or `packages/utils`)
3. Update `package.json` with appropriate metadata and workspace name (e.g., `@kumix/<name>`)
4. Create `tsdown.config.ts` for build configuration
5. Add TypeScript configuration (`tsconfig.json`)
6. Add the package to the workspace (Turborepo and root `workspaces` already include `packages/*`)

### Package Structure

```
packages/your-package/
├── src/
│   ├── index.ts          # Main exports
│   ├── types.ts          # Type definitions
│   └── ...
├── package.json          # Package metadata
├── tsdown.config.ts      # Build configuration
├── tsconfig.json         # TypeScript configuration
├── .env.example          # Environment variables (if needed)
└── README.md             # Package documentation
```

### Publishing Packages (Maintainers Only)

This project uses [Changesets](https://github.com/changesets/changesets) for version management:

1. **Create a changeset**:

   ```bash
   bunx changeset
   ```

   Follow the prompts to describe your changes.

2. **Version packages**:

   ```bash
   bun run version
   ```

   This updates package versions and changelogs.

3. **Publish to npm**:

   ```bash
   bun run release
   ```

   Runs `scripts/publish.sh` — publishes changed packages (idempotent; skips versions already on npm) and creates git tags. CI builds before publishing.

## Security

If you discover a security vulnerability within Kumix Toolkits, please send an email to hai@kumix.io. All security vulnerabilities will be promptly addressed.

**Do not report security issues through public GitHub issues.**

## Questions and Support

If you have questions or need help:

- Check the [documentation](./README.md) and package READMEs
- Search [existing issues](https://github.com/kumixlabs/toolkits/issues) and [discussions](https://github.com/kumixlabs/toolkits/discussions)
- Open a new [discussion](https://github.com/kumixlabs/toolkits/discussions) for questions
- Open an [issue](https://github.com/kumixlabs/toolkits/issues) for bug reports

## License

By contributing to Kumix Toolkits, you agree that your contributions will be licensed under the MIT License.
