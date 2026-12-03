"""Generate native project roles and Claude skill adapters from shared sources."""
import json
from pathlib import Path
import re
import sys

ROOT = Path(__file__).resolve().parents[2]
roles = json.loads((ROOT / '.agents/roles.json').read_text(encoding='utf-8'))
manifest = json.loads((ROOT / '.agents/tooling.json').read_text(encoding='utf-8'))
check = sys.argv[1:] == ['--check']
if sys.argv[1:] and not check:
    raise SystemExit('Usage: sync-agent-setup.py [--check]')

def write(relative: str, content: str) -> None:
    target = ROOT / relative
    if target.is_file() and target.read_text(encoding='utf-8') == content:
        return
    if check:
        raise SystemExit(f'Generated file is missing or stale: {relative}')
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(content, encoding='utf-8', newline='\n')

for role in roles:
    name = 'rb-' + role['id']
    body = "Follow AGENTS.md. Read it only if absent from context.\n\n" + role['instructions'] + '\n'
    if role.get('skills'):
        body += 'Domain skills, only when the task matches: read .agents/skills/<name>/SKILL.md for ' + ', '.join(role['skills']) + '.\n'
    if role['readonly']:
        body += "Do not edit files or mutate external state.\n"
    write(f'.codex/agents/{name}.toml',
          f'name = {json.dumps(name.replace("-", "_"))}\ndescription = {json.dumps(role["description"], ensure_ascii=False)}\n'
          f'developer_instructions = """\n{body}"""\n')
    # Cursor subagents accept only `inherit` or a specific model ID, so no economy model is set there.
    cursor = f'---\nname: {name}\ndescription: {json.dumps(role["description"], ensure_ascii=False)}\nreadonly: {str(role["readonly"]).lower()}\n---\n\n{body}'
    write(f'.cursor/agents/{name}.md', cursor)
    # Read-only reviewers get file/search tools only; other roles inherit the parent's tools.
    tools = 'tools: Read, Glob, Grep\n' if role['readonly'] else ''
    # Claude Code only: `haiku` for routine read/synthesis roles; sensitive roles inherit the session model.
    claude_model = 'model: haiku\n' if role.get('tier') == 'economy' else ''
    write(f'.claude/agents/{name}.md', f'---\nname: {name}\ndescription: {json.dumps(role["description"], ensure_ascii=False)}\n{tools}{claude_model}---\n\n{body}')

for directory in sorted(manifest['skills']):
    skill = ROOT / '.agents/skills' / directory
    source = skill / 'SKILL.md'
    text = source.read_text(encoding='utf-8')
    metadata = text.split('---', 2)[1]
    name = re.search(r'^name:\s*(.+)$', metadata, re.M).group(1).strip().strip('"\'')
    description_match = re.search(r'^description:\s*(.*(?:\n[ \t]+.*)*)', metadata, re.M)
    description = description_match.group(1).strip()
    if description.startswith(('>', '|')):
        description = ' '.join(description[1:].split())
    else:
        description = description.strip('"\'')
    write(f'.claude/skills/{name}/SKILL.md',
          f'---\nname: {name}\ndescription: {json.dumps(description, ensure_ascii=False)}\n---\n\n'
          f'Read and follow the full shared skill at `.agents/skills/{skill.name}/SKILL.md` from the project root. '
          'Load its referenced resources only as needed. Resolve its scripts and references against that shared skill directory. '
          'For examples assuming a global CODEX_HOME skill path, use the equivalent installed project path. '
          'Follow AGENTS.md and the user\'s existing authorization.\n')

write('CLAUDE.md', '@AGENTS.md\n')
write('.cursor/rules/rappel-beauty.mdc', '---\ndescription: Rappel Beauty project instructions\nalwaysApply: true\n---\n\nFollow the root `AGENTS.md`. Read it only if Cursor has not already loaded it.\n')
if not check:
    print(json.dumps({'roles_per_client':len(roles), 'shared_skills':len(manifest['skills'])}, indent=2))
