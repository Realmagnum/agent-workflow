#!/usr/bin/env node
import * as workflow from '../src/workflow.mjs';

const help = `Agent Workflow — small steps, explicit approval, recorded checks.
Usage (from your project's Git root):
  agent-workflow init [--tool opencode|claude|codex|generic] [--dry-run] [--update]
  agent-workflow context [name] [--json]
  agent-workflow validate [--staged] [--json|--render]
  agent-workflow new [name] --route fix|feature|product|cross-repo|infra --title "Outcome" [--depth brief|spec|architecture]
  agent-workflow docs <name> [--dry-run]
  agent-workflow approve <name> --by "Actual approver"
  agent-workflow check <name> [--timeout seconds] -- <program> [args]
  agent-workflow review <name> --by "Actual reviewer" --note "Findings" [--self] [--architecture-note "Impact and evidence"]
      --result "MS-001 verified | src/login.js | test/login.js | Empty input rejected" (repeat per ID)
      Outcomes: verified, partial, failed. Use - for missing paths on partial/failed.
  agent-workflow abandon <name> --reason "Why this change is dropped"
  agent-workflow finish <name>
  agent-workflow status [name] [--json]
      Inspect optional clarity hints before approval and after review.
  agent-workflow doctor

Use node /path/to/agent-workflow/bin/agent-workflow.mjs instead if not on PATH.
Commands are NOT sandboxed. Completion does NOT authorize publication/deploy.
Русское руководство: README.md; English: docs/README.en.md
`;
function parse(args, allowed) {
  const opts = {}; const positional = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (!arg.startsWith('--')) { positional.push(arg); continue; }
    const key = arg.slice(2);
    if (!allowed.includes(key)) throw new Error(`Unknown option ${arg}. Use --help.`);
    if (key === 'result') {
      if (!args[i + 1] || args[i + 1].startsWith('--')) throw new Error('Missing value for --result.');
      (opts.result ??= []).push(args[++i]);
      continue;
    }
    if (Object.hasOwn(opts, key)) throw new Error(`Duplicate option ${arg}.`);
    if (['dry-run', 'update', 'self', 'json', 'staged', 'render'].includes(key)) opts[key] = true;
    else { if (!args[i + 1] || args[i + 1].startsWith('--')) throw new Error(`Missing value for ${arg}.`); opts[key] = args[++i]; }
  }
  return { opts, positional };
}
try {
  const [command, ...args] = process.argv.slice(2);
  if (!command || command === '--help' || command === 'help') console.log(help);
  else {
    const commands = {
      init: ['tool', 'dry-run', 'update'], new: ['route', 'title', 'depth'], approve: ['by'],
      context: ['json'], docs: ['dry-run'],
      check: ['timeout'], review: ['by', 'note', 'self', 'result', 'architecture-note'], abandon: ['reason'],
      validate: ['staged', 'json', 'render'],
      finish: [], status: ['json'], doctor: [],
    };
    if (!Object.hasOwn(commands, command)) throw new Error(`Unknown command ${command}. Use --help.`);
    const separator = args.indexOf('--');
    if (command === 'check' && separator < 0) throw new Error('Put the check command after --, for example: check fix-login -- node --test');
    const { opts, positional } = parse(command === 'check' ? args.slice(0, separator) : args, commands[command]);
    const max = ['init', 'doctor', 'validate'].includes(command) ? 0 : 1;
    const min = ['new', 'status', 'context'].includes(command) ? 0 : max;
    if (positional.length < min || positional.length > max) throw new Error(`Unexpected or missing arguments for ${command}. Use --help.`);
    const root = workflow.repository(process.cwd());
    const slug = positional[0];
    const run = () => {
      switch (command) {
        case 'init': return workflow.init(root, opts.tool, opts['dry-run'], { update: opts.update });
        case 'new': {
          if (!opts.title?.trim()) throw new Error('Provide --title describing the desired outcome.');
          return workflow.createChange(root, slug || workflow.suggestSlug(root, opts.title), opts.route, opts.title, opts.depth);
        }
        case 'context': return workflow.context(root, slug, opts.json);
        case 'validate': return workflow.validate(root, opts);
        case 'docs': return workflow.docs(root, slug, opts['dry-run']);
        case 'approve': return workflow.approve(root, slug, opts.by);
        case 'check': { const r = workflow.check(root, slug, args.slice(separator + 1), opts.timeout === undefined ? {} : { timeout: Number(opts.timeout) }); if (!r.passed) process.exitCode = 1; return r.message; }
        case 'review': return workflow.review(root, slug, opts.by, opts.note, { self: opts.self, results: opts.result, architectureNote: opts['architecture-note'] });
        case 'abandon': return workflow.abandon(root, slug, opts.reason);
        case 'finish': return workflow.finish(root, slug);
        case 'status': return opts.json ? JSON.stringify(workflow.statusJson(root, slug), null, 2) : workflow.status(root, slug);
        case 'doctor': return workflow.doctor(root);
      }
    };
    const readOnly = ['init', 'status', 'doctor', 'context', 'validate'].includes(command) || (command === 'docs' && opts['dry-run']);
    console.log(readOnly ? run() : workflow.withLock(root, run));
  }
} catch (error) {
  console.error(`Error: ${error.message}`);
  process.exitCode = 1;
}
