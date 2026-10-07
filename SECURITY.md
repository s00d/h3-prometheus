# Security

## Supported versions

| Version | Supported |
|---------|-----------|
| 0.1.x   | Yes       |

## Reporting a vulnerability

Please report security issues privately via [GitHub Security Advisories](https://github.com/s00d/h3-prometheus/security/advisories/new) for this repository.

Do not open a public issue for vulnerabilities that could expose scrape endpoints, tokens, or enable metric label injection / cardinality attacks in production.

## Operational notes

- In production, protect `/metrics` with `H3_PROMETHEUS_TOKEN` or a custom `authorize` handler.
- Treat `labels.custom` as trusted configuration: high-cardinality or PII labels are the caller's responsibility.
