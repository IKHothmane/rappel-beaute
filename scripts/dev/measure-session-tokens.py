"""Read-only: print token usage of the first request and session totals from local Claude Code transcripts.

The first request carries the fixed prefix (system prompt, tool and skill listings, agent
descriptions, CLAUDE.md), so comparing it across sessions that use the same model measures
what the agent setup costs before any task starts. Makes no API call.
Usage: python scripts/dev/measure-session-tokens.py [count]
"""
import json
from pathlib import Path
import re
import sys

ROOT = Path(__file__).resolve().parents[2]
folder = Path.home() / '.claude/projects' / re.sub(r'[^A-Za-z0-9]', '-', str(ROOT))
limit = int(sys.argv[1]) if len(sys.argv) > 1 else 8
print('session   date              model              first_request(in+cache_write+cache_read)  | totals: input cache_write cache_read output')
for transcript in sorted(folder.glob('*.jsonl'), key=lambda p: p.stat().st_mtime, reverse=True)[:limit]:
    first, totals = None, [0, 0, 0, 0]
    for line in transcript.open(encoding='utf-8', errors='replace'):
        try:
            entry = json.loads(line)
        except ValueError:
            continue
        message = entry.get('message') or {}
        usage = message.get('usage')
        if entry.get('type') != 'assistant' or not usage:
            continue
        values = [usage.get(k) or 0 for k in ('input_tokens', 'cache_creation_input_tokens', 'cache_read_input_tokens', 'output_tokens')]
        totals = [a + b for a, b in zip(totals, values)]
        if first is None:
            first = (entry.get('timestamp', '')[:16], message.get('model', '?'), sum(values[:3]))
    if first:
        print(f'{transcript.stem[:8]}  {first[0]}  {first[1]:<18} {first[2]:>10}                                  | {totals[0]} {totals[1]} {totals[2]} {totals[3]}')
