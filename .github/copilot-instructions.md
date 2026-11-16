## graphify

For any question about this repo's architecture, structure, components, or how to add/modify/find
code, your first action should be `graphify query "<question>"` when `graphify-out/graph.json`
exists. Use `graphify path "<A>" "<B>"` for relationship questions and `graphify explain "<concept>"`
for focused-concept questions. These return a scoped subgraph, usually much smaller than the full
report or raw grep output.

Triggers: "how do I…", "where is…", "what does … do", "add/modify a <component>",
"explain the architecture", or anything that depends on how files or classes relate.

If `graphify-out/wiki/index.md` exists, use it for broad navigation. Read `graphify-out/GRAPH_REPORT.md`
only for broad architecture review or when query/path/explain do not surface enough context. Only read
source files when (a) modifying/debugging specific code, (b) the graph lacks the needed detail, or
(c) the graph is missing or stale.

Type `/graphify` in Copilot Chat to build or update the graph.

## POS UI requirements

- The UI must always use light mode with bright backgrounds, regardless of the operating system or browser theme. Do not add dark mode or follow system color-scheme preferences.
- The production target is a Windows POS desktop. Mobile support and mobile-specific responsive layouts are out of scope; accommodate POS display and desktop window sizes instead.

See the [frontend requirements](../speypos-pwa/README.md#platform-and-ui-requirements).

## Runtime Notes

The backend workspace (`speypos-local`) requires Node.js 18.x to run and to execute the SQLite-backed tests. If you see a native module mismatch from `better-sqlite3`, switch the shell to Node 18 before starting the backend or running tests.

Recommended command:

```sh
nvm use 18
```
