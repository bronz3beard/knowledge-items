# Security policy

## Reporting a vulnerability

Please report a vulnerability privately, through GitHub's private vulnerability
reporting, and not in a public issue, pull request or discussion:

1. Open the repository's **Security** tab
   (`https://github.com/bronz3beard/knowledge-items/security`).
2. Choose **Report a vulnerability**.
3. Say what is affected (the library, the `knowledge-items` command or the
   `knowledge-items-mcp` server, and which version), how to reproduce it, and
   what an attacker could do with it.

You get an answer in the advisory thread. Once a fix is released, the advisory
is published and names the fixed version.

## Supported versions

| Version | Supported                |
| ------- | ------------------------ |
| 1.x     | Yes, the latest release  |
| < 1.0   | No                       |

Fixes go into a new release of the latest 1.x line; older releases are not
patched. The package needs Node 26 or later; a problem that only shows on an
older Node is out of scope.

## Scope

In scope, the code in this repository:

- the library (`dist/`, built from `src/`) and its public API;
- the `knowledge-items` command line;
- the `knowledge-items-mcp` server, including what its tool texts show to a
  model;
- the store on disk: reading, writing, copying, approving and locking items,
  and how paths, links and permissions in the store folder are handled;
- the metadata schema in `spec/`.

Out of scope:

- vulnerabilities in a dependency (such as the MCP SDK) or in Node itself:
  report those to their maintainers; tell us if this package needs to update;
- a user or agent that already has write access to the store folder writing
  content into items: the store holds what it is given;
- attacks that need control of the machine, the user's account or the MCP
  client.
