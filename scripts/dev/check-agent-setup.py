"""Validate project agent files without starting agents or changing external state."""
import json
from pathlib import Path
import re
import subprocess
import sys
import tomllib

ROOT = Path(__file__).resolve().parents[2]
roles = json.loads((ROOT / '.agents/roles.json').read_text(encoding='utf-8'))
manifest = json.loads((ROOT / '.agents/tooling.json').read_text(encoding='utf-8'))
config = tomllib.loads((ROOT / '.codex/config.toml').read_text(encoding='utf-8'))
assert config['agents']['enabled'] is True
assert len(roles) == len({role['id'] for role in roles}) == 10
assert config['agents']['max_concurrent_threads_per_session'] == manifest['codexMaxConcurrentAgents'] == 2
assert all('proactivement' not in role['description'].lower() for role in roles)
assert set(manifest['roleSources']) == {role['id'] for role in roles}
for source in manifest['roleSources'].values():
    assert source['repository'] in manifest['repositories'] and source['path'].endswith('.md')
subprocess.run([sys.executable, str(ROOT / 'scripts/dev/sync-agent-setup.py'), '--check'], check=True)
for role in roles:
    name = 'rb-' + role['id']
    native = tomllib.loads((ROOT / f'.codex/agents/{name}.toml').read_text(encoding='utf-8'))
    assert native['name'] == name.replace('-','_') and native['developer_instructions']
    assert 'model' not in native and 'sandbox_mode' not in native and 'approval_policy' not in native
    for client in ['.cursor','.claude']:
        text = (ROOT / client / 'agents' / f'{name}.md').read_text(encoding='utf-8')
        assert text.startswith('---\n') and f'name: {name}\n' in text and 'Follow AGENTS.md' in text
    economy = role.get('tier') == 'economy'
    assert ('model: haiku' in (ROOT / f'.claude/agents/{name}.md').read_text(encoding='utf-8')) == economy
    assert 'model:' not in (ROOT / f'.cursor/agents/{name}.md').read_text(encoding='utf-8')
    assert 'model' not in tomllib.loads((ROOT / f'.codex/agents/{name}.toml').read_text(encoding='utf-8'))
    for skill in role.get('skills', []):
        assert (ROOT / '.agents/skills' / skill / 'SKILL.md').is_file(), (name, skill)
        for path in [f'.cursor/agents/{name}.md', f'.claude/agents/{name}.md', f'.codex/agents/{name}.toml']:
            text = (ROOT / path).read_text(encoding='utf-8')
            assert '.agents/skills/<name>/SKILL.md for ' in text and skill in text, (path, skill)
    if role['readonly']:
        assert 'readonly: true' in (ROOT / f'.cursor/agents/{name}.md').read_text(encoding='utf-8')
        assert 'tools: Read, Glob, Grep' in (ROOT / f'.claude/agents/{name}.md').read_text(encoding='utf-8')
assigned = {skill for role in roles for skill in role.get('skills', [])}
assert assigned == set(manifest['skills']), sorted(assigned ^ set(manifest['skills']))  # every skill has a domain owner
for skill_file in (ROOT / '.agents/skills').glob('*/SKILL.md'):
    for target in re.findall(r'\]\((?!https?:|#|mailto:)([^)\s#]+)', skill_file.read_text(encoding='utf-8')):
        assert (skill_file.parent / target).exists(), (skill_file.parent.name, target)
for skill in manifest['skills']:
    source = ROOT / '.agents/skills' / skill / 'SKILL.md'
    text = source.read_text(encoding='utf-8')
    assert not re.search(r'^allowed-tools:', text.split('---', 2)[1], re.M), source
    name = re.search(r'^name:\s*(.+)$',text,re.M).group(1).strip().strip('"\'')
    assert (ROOT / '.claude/skills' / name / 'SKILL.md').is_file()
for repo in manifest['repositories'].values():
    assert re.fullmatch(r'[0-9a-f]{40}', repo['revision'])
    if 'licensePath' in repo:
        assert (ROOT / repo['licensePath']).is_file()
assert set(manifest['skills'].values()) <= {*manifest['repositories'], 'local'}
assert set(manifest['skills']) == {p.parent.name for p in (ROOT / '.agents/skills').glob('*/SKILL.md')}
for client in ['.mcp.json','.cursor/mcp.json']:
    servers = json.loads((ROOT / client).read_text(encoding='utf-8'))['mcpServers']
    for name, definition in manifest['stdioServers'].items():
        assert servers[name]['command'] == 'node' and Path(servers[name]['args'][0]).is_file()
        assert definition['version'] and 'latest' not in definition['version']
        expected = [(ROOT / 'scripts/dev/mcp-server.mjs').as_posix(), name, *definition.get('launcherArgs', [])]
        assert servers[name]['args'] == expected == config['mcp_servers'][name]['args']
        assert config['mcp_servers'][name].get('enabled', True) == definition.get('codexEnabled', True)
    for name in manifest['httpServers']:
        assert name in servers and name in config['mcp_servers']
policy = manifest['mcpPolicy']
assert not set(policy['alwaysOn']) & {*policy['onDemand'], *policy['disabledForProject']}
claude_servers = json.loads((ROOT / '.mcp.json').read_text(encoding='utf-8'))['mcpServers']
claude_settings = json.loads((ROOT / '.claude/settings.json').read_text(encoding='utf-8'))
assert set(policy['alwaysOn'] + policy['onDemand'] + policy['disabledForProject']) == set(claude_servers)  # definitions kept, none unclassified
assert claude_settings['skillOverrides'] == {'react-best-practices': 'off'}  # profile skill duplicates the project's vercel-react-best-practices
assert claude_settings['disabledMcpjsonServers'] == policy['onDemand'] + policy['disabledForProject']
for name in {*manifest['stdioServers'], *manifest['httpServers']}:
    assert (name in policy['alwaysOn']) == config['mcp_servers'][name].get('enabled', True), name
assert (ROOT / 'CLAUDE.md').read_text(encoding='utf-8').strip() == '@AGENTS.md'
cursor_rule = (ROOT / '.cursor/rules/rappel-beauty.mdc').read_text(encoding='utf-8')
assert 'alwaysApply: true\n' in cursor_rule and '`AGENTS.md`' in cursor_rule
print(json.dumps({'result':'PASS','roles_per_client':len(roles),'skills':len(manifest['skills']),'managed_mcp_servers':len(manifest['stdioServers'])+len(manifest['httpServers']),'mcp_always_on':policy['alwaysOn'],'global_permissions_modified':False},indent=2))
