#!/usr/bin/env python3
"""يبني نسخة صفحة واحدة: كل JS و CSS مضمّن في index.html بدون أي استيراد خارجي."""
import os, re, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = sys.argv[1] if len(sys.argv) > 1 else '/tmp/pubsite'

ORDER = ['domain', 'config', 'supabase', 'store', 'three', 'world', 'ui', 'main']
SPEC = {'./domain.js': 'domain', './config.js': 'config', './supabase.js': 'supabase',
        './store.js': 'store', './three.js': 'three', './world.js': 'world',
        './ui.js': 'ui', './main.js': 'main'}

IMP = re.compile(r"^import\s+(.+?)\s+from\s+'([^']+)';?\s*$", re.M)
DECL = re.compile(r"^export\s+(?:async\s+)?(?:function|class|const|let|var)\s+([A-Za-z_$][\w$]*)", re.M)


def transform_imports(src):
    def sub(m):
        what, spec = m.group(1).strip(), m.group(2)
        mid = SPEC.get(spec)
        if mid is None:
            raise SystemExit('unknown import: ' + spec)
        if what.startswith('* as '):
            return "const %s = __m['%s'];" % (what[5:].strip(), mid)
        if what.startswith('{'):
            inner = what.strip()[1:-1]
            parts = []
            for item in inner.split(','):
                item = item.strip()
                if not item:
                    continue
                if ' as ' in item:
                    a, b = [x.strip() for x in item.split(' as ')]
                    parts.append('%s: %s' % (a, b))
                else:
                    parts.append(item)
            return "const { %s } = __m['%s'];" % (', '.join(parts), mid)
        return "const %s = __m['%s'].default;" % (what, mid)
    return IMP.sub(sub, src)


def module_body(name, src):
    if name == 'three':
        return "const mod = window.__THREE__;\nreturn { default: mod };"
    src = transform_imports(src)
    names = DECL.findall(src)
    src = re.sub(r"^export\s+(?=(?:async\s+)?(?:function|class|const|let|var)\s)", '', src, flags=re.M)
    assert 'export ' not in src, 'leftover export in ' + name
    ret = ', '.join(names)
    return src + "\nreturn { %s };" % ret


parts = []
for name in ORDER:
    body = module_body(name, open(os.path.join(ROOT, 'src', name + '.js'), encoding='utf-8').read())
    if name == 'main':
        parts.append("__m['main'] = function(){\n%s\n};" % body.replace('return { };\n', ''))
    else:
        parts.append("__m['%s'] = (function(){\n%s\n})();" % (name, body))

app_js = "(function(){\nconst __m = {};\n" + "\n".join(parts) + """
try {
  __m['main']();
} catch (e) {
  console.error(e);
  const err = document.getElementById('bootError');
  if (err) { err.hidden = false; err.textContent = 'تعذّر تشغيل التطبيق: ' + (e && e.message ? e.message : e); }
}
})();
"""

# three.js: تحويل قائمة التصدير في نهاية الملف إلى كائن عام
vendor = open(os.path.join(ROOT, 'vendor', 'three.module.min.js'), encoding='utf-8').read()
i = vendor.rindex('export{')
head, tail = vendor[:i], vendor[i:]
inner = tail[len('export{'):].rstrip()
inner = inner[:inner.rindex('}')]
pairs = []
for part in inner.split(','):
    part = part.strip()
    if not part:
        continue
    if ' as ' in part:
        o, n = [x.strip() for x in part.split(' as ')]
        pairs.append('%s:%s' % (n, o))
    else:
        pairs.append('%s:%s' % (part, part))
vendor_js = head + 'window.__THREE__={' + ','.join(pairs) + '};\n'

html = open(os.path.join(ROOT, 'index.html'), encoding='utf-8').read()
css = open(os.path.join(ROOT, 'styles.css'), encoding='utf-8').read()
html = html.replace('<link rel="stylesheet" href="styles.css">', '<style>\n' + css + '\n</style>')
html = html.replace('<script type="module" src="src/boot.js"></script>',
                    '<script type="module">\n' + vendor_js + '</script>\n'
                    '<script type="module">\n' + app_js + '</script>')
assert 'src/boot.js' not in html and 'styles.css' not in html

os.makedirs(OUT, exist_ok=True)
with open(os.path.join(OUT, 'index.html'), 'w', encoding='utf-8') as f:
    f.write(html)
print('built', os.path.join(OUT, 'index.html'), len(html), 'bytes; three exports:', len(pairs))
