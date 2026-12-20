# Lucas
Standalone Node.js prototype for a fictional inspection workflow. Requires Node.js 22.13 or newer.

Run npm start and open http://127.0.0.1:4320. Run npm test for the bundled synthetic workflow checks. Data stays in local SQLite. Role selection is a loopback-only test feature.

Slack, Outlook and accounting results are simulated. Provider checks are off unless a project-specific test key is supplied. The application checks tool metadata separately from the fictional job workflow.
