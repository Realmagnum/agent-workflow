# Security and trust boundaries

Agent Workflow is a local decision/evidence log, **not a security boundary** and not a sandbox. It does not authenticate approvers or reviewers, does not isolate commands, and does not authorize deployment or publication. See [docs/safety.md](docs/safety.md).

If you find a problem that could cause a false "passed"/"completed" result, data loss, or secret exposure, report it privately to the repository owner. Do not attach secrets or private source code. Include the affected commit, operating system, Node/Git versions, and a minimal reproduction in an isolated temporary repository.
