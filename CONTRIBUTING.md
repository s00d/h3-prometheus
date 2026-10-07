# Contributing

Thanks for improving **h3-prometheus**.

## Development

```bash
npm install
npm run typecheck
npm test
npm run build
```

Optional playground:

```bash
npm run build
npm run dev:playground
```

## Guidelines

- Keep default metric labels low-cardinality (no raw paths, query strings, IPs, or user agents).
- Put optional / higher-cost signals behind `collect` flags with safe defaults.
- Prefer small, focused pull requests with tests for behavior changes.
- Document new options and metrics in `README.md` and `CHANGELOG.md`.

## Pull requests

1. Fork and create a feature branch from `main`.
2. Ensure `npm test` and `npm run typecheck` pass.
3. Open a PR describing *why* the change is needed.
