"""Seed the dedicated Olivia instance from the verified UVB Astro pages."""
import hashlib
import json
from datetime import datetime, timezone
from pathlib import Path
import sys

HERE = Path(__file__).resolve().parent
catalog = json.loads(Path(sys.argv[1]).read_text())
documents = []
for item in catalog:
    path = item['path']
    if not item['text'].strip():
        continue
    documents.append({
        'id': hashlib.sha256(path.encode()).hexdigest()[:32],
        'source': path, 'title': item['title'][:255], 'content': item['text'][:180000],
        'metadata': {'kind': 'page', 'section': path, 'locale': 'es'},
    })
data = {'schemaVersion': 1, 'documents': documents, 'catalog': {}}
manifest = dict(data, revision=hashlib.sha256(json.dumps(data, ensure_ascii=False, sort_keys=True, separators=(',', ':')).encode()).hexdigest(),
                publishedAt=datetime.now(timezone.utc).isoformat())
directory = HERE / 'knowledge'
directory.mkdir(exist_ok=True)
(directory / 'manifest.json').write_text(json.dumps(manifest, ensure_ascii=False))
(directory / 'system.txt').write_text((HERE / 'system.txt').read_text())
print(f'{len(documents)} published UVB pages indexed.')
