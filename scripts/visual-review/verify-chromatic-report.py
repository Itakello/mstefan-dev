"""Verify provider-reported test identities as well as action aggregate counts."""
from collections import Counter
import json
import pathlib
import sys
import xml.etree.ElementTree as ET

index = json.loads(pathlib.Path(sys.argv[1]).read_text())
modes = ('Desktop dark', 'Desktop light', 'Mobile dark', 'Mobile light')
expected = Counter(
    (entry['title'].replace('/', '.').replace('|', '.'), f"{entry['name']} {mode}")
    for entry in index['entries'].values() if entry['type'] == 'story'
    for mode in modes
)
report = pathlib.Path(sys.argv[2])
if report.stat().st_size > 1024 * 1024:
    raise ValueError('Chromatic report exceeds limit')
tests = ET.parse(report).findall('.//testcase')
actual = Counter((test.get('classname'), test.get('name')) for test in tests)
if not expected or any(count != 1 for count in expected.values()) or actual != expected:
    raise ValueError('Chromatic report is missing, duplicating or substituting story modes')
if any(test.find(tag) is not None for test in tests for tag in ('error', 'failure', 'skipped')):
    raise ValueError('Chromatic report contains unpassed story modes')
