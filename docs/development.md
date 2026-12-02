# Local development

Use a Linux checkout with Node.js 22.22.0 or newer, npm and Bun 1.4 for source tests. The default product is the project-local CLI and stdio MCP server.

```sh
# Install the root lockfile and check the headless source.
npm run setup
npm run check

# Build the command and execution worker, then read the local help.
npm run build
node bin/orgsdk.mjs --help
```

For a project outside the checkout, supply its absolute path with `node bin/orgsdk.mjs tool call list_projects --project /path/to/repository`. Replace the example path with an existing directory. To test direct CLI commands in that directory, use the absolute path to the built launcher's `bin/orgsdk.mjs`. Use a disposable project for development runs.

Verify the distributable package by packing and installing it in a clean environment. [Build, pack and release checks](npm-distribution.md) · [Harness setup and first saved action](headless.md)

The 2.10.0 source guide records the historical development server, Studio and installation database setup for maintainers of that release. [2.10.0 local development](https://github.com/OrgSDK/OrgSDK/blob/v2.10.0/docs/development.md)
