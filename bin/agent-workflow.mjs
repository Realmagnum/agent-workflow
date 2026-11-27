#!/usr/bin/env node
import * as workflow from '../src/workflow.mjs';

const help = `Agent Workflow — small steps, explicit approval, recorded checks.
Usage (from your project's Git root):
  agent-workflow init [--tool opencode|claude|codex|generic] [--dry-run]
  agent-workflow new <name> --route fix|feature|product|cross-repo|infra --title "Outcome"
  agent-workflow approve <name> --by "Actual approver"
  agent-workflow check <name> -- <program> [args]
  agent-workflow review <name> --by "Independent reviewer" --note "Findings"
  agent-workflow finish <name>
  agent-workflow status [name]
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
    if (Object.hasOwn(opts, key)) throw new Error(`Duplicate option ${arg}.`);
    if (key === 'dry-run') opts[key] = true;
    else { if (!args[i + 1] || args[i + 1].startsWith('--')) throw new Error(`Missing value for ${arg}.`); opts[key] = args[++i]; }
  }
  return { opts, positional };
}
try {
  const [command, ...args] = process.argv.slice(2);
  if (!command || command === '--help' || command === 'help') console.log(help);
  else {
    const commands = { init: ['tool', 'dry-run'], new: ['route', 'title'], approve: ['by'], review: ['by', 'note'], finish: [], status: [], doctor: [], check: [] };
    if (!Object.hasOwn(commands, command)) throw new Error(`Unknown command ${command}. Use --help.`);
    const separator = args.indexOf('--');
    if (command === 'check' && separator < 0) throw new Error('Put the check command after --, for example: check fix-login -- node --test');
    const { opts, positional } = parse(command === 'check' ? args.slice(0, separator) : args, commands[command]);
    const expected = ['init', 'doctor'].includes(command) ? 0 : 1;
    if (positional.length > expected || (command !== 'status' && positional.length !== expected)) throw new Error(`Unexpected or missing arguments for ${command}. Use --help.`);
    const root = workflow.repository(process.cwd());
    const slug = positional[0];
    const run = () => {
      switch (command) {
        case 'init': return workflow.init(root, opts.tool, opts['dry-run']);
        case 'new': return workflow.createChange(root, slug, opts.route, opts.title);
        case 'approve': return workflow.approve(root, slug, opts.by);
        case 'check': { const r = workflow.check(root, slug, args.slice(separator + 1)); if (!r.passed) process.exitCode = 1; return r.message; }
        case 'review': return workflow.review(root, slug, opts.by, opts.note);
        case 'finish': return workflow.finish(root, slug);
        case 'status': return workflow.status(root, slug);
        case 'doctor': return workflow.doctor(root);
      }
    };
    console.log(['init', 'status', 'doctor'].includes(command) ? run() : workflow.withLock(root, run));
  }
} catch (error) {
  console.error(`Error: ${error.message}`);
  process.exitCode = 1;
}
