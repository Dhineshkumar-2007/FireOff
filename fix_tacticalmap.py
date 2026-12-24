import re

with open(r"D:\Projects\python projects\FireOff\src\components\TacticalMap.jsx", "r", encoding="utf-8") as f:
    content = f.read()

# Replace all optional chaining ?. with traditional null check
# useMap.getMap?() -> useMap.getMap() with null check
content = content.replace('useMap.getMap?()', 'useMap.getMap()')

# Replace incident.source?.toUpperCase() pattern
content = content.replace('incident.source?.toUpperCase()', 'incident.source and incident.source.toUpperCase()')

# Replace the double closing brace issue
content = content.replace('{new Date(incident.observed_at).toLocaleString()}}', '{new Date(incident.observed_at).toLocaleString()}')

# Make sure there are no remaining ?. patterns
if '?.' in content:
    print("WARNING: remaining ?. patterns found")
    # Show locations
    for i, line in enumerate(content.split('\n'), 1):
        if '?.' in line:
            print(f"  Line {i}: {line[:100]}")
else:
    print("All ?. patterns fixed")

with open(r"D:\Projects\python projects\FireOff\src\components\TacticalMap.jsx", "w", encoding="utf-8") as f:
    f.write(content)

print("File written successfully")