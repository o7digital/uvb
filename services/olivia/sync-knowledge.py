"""Read the generated manifest from stdin on the UVB Olivia host."""
import json
import sys
import urllib.request
from pathlib import Path

root = Path('/opt/o7/apps/uvb-olivia36')
configuration = dict(line.split('=', 1) for line in (root / '.env').read_text().splitlines() if '=' in line)
manifest = sys.stdin.buffer.read(2500001)
if len(manifest) > 2500000:
    raise SystemExit('Knowledge manifest exceeds the limit')
request = urllib.request.Request(
    'http://127.0.0.1:8142/knowledge/sync',
    data=manifest,
    headers={'Content-Type': 'application/json', 'Authorization': 'Bearer ' + configuration['UVB_OLIVIA_KEY']},
)
with urllib.request.urlopen(request, timeout=120) as response:
    payload = json.load(response)
    print(json.dumps({'version': payload['version'], 'changed': payload['changed'], 'stats': payload['stats']}))
