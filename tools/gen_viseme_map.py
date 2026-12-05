# -*- coding: utf-8 -*-
"""生成 汉字->viseme 口型码 的紧凑字典，供前端音素级口型绑定使用。
viseme 码: M(闭唇) a(啊) b(大张) e(诶) i(衣) o(哦) u(乌) f(咬唇)
"""
from pypinyin import pinyin, Style
import json

# 拼音 -> viseme 规则
def py2viseme(py):
    p = py.lower().replace('ü','v').replace('ü','v')
    # 去掉声调数字
    p = ''.join(c for c in p if not c.isdigit())
    if not p: return 'M'
    initial = p[0]
    # 唇音：b/p/m 闭唇，f 咬唇
    if initial in ('b','p','m'): return 'M'
    if initial == 'f': return 'f'
    # 找韵母主元音（按优先级 a>o>e>i>u>v）
    vowels = [c for c in p if c in 'a o e i u v'.split()]
    if not vowels:
        # 翘舌/平舌无声母元音情况，如 zhi/chi/shi 已含 i
        return 'i'
    s = ''.join(vowels)
    if 'a' in s:
        # a/ang/ao/an 大张更自然
        return 'b'
    if 'o' in s: return 'o'
    if 'e' in s: return 'e'
    if 'i' in s: return 'i'
    if 'u' in s: return 'u'
    if 'v' in s: return 'u'
    return 'M'

# 覆盖常用汉字：CJK 基本区常用范围 + 扩展，逐个尝试拼音
codes = {}
# 用 pypinyin 内置词组无法枚举全部汉字，按 Unicode 常用区遍历
for cp in range(0x4E00, 0x9FA6):
    ch = chr(cp)
    try:
        py = pinyin(ch, style=Style.NORMAL, heteronym=False)[0][0]
    except Exception:
        continue
    if not py:
        continue
    codes[ch] = py2viseme(py)

# 补充常见语气词/标点兜底
extra = {'嗯':'M','啊':'a','哦':'o','呀':'a','呢':'e','吧':'a','吗':'a','啦':'a','喽':'o','哦':'o','唉':'e','嗨':'a','喂':'i'}
codes.update(extra)

print('汉字映射数:', len(codes))
# 输出紧凑 JS：用两个等长字符串 chars/vals 存储，运行时建 Map
chars = ''.join(codes.keys())
vals = ''.join(codes.values())
js = '/* 自动生成：汉字->viseme 口型码 映射（pypinyin 生成，勿手改） */\n'
js += 'window.VISEME_MAP=(function(){\n'
js += '  const C=' + json.dumps(chars, ensure_ascii=False) + ';\n'
js += '  const V=' + json.dumps(vals, ensure_ascii=False) + ';\n'
js += '  const M=new Map(); for(let i=0;i<C.length;i++) M.set(C[i],V[i]||"M");\n'
js += '  return { get:(ch)=>M.get(ch)||null, size:M.size };\n'
js += '})();\n'
with open('js/viseme-map.js','w',encoding='utf-8') as f:
    f.write(js)
import os
print('written js/viseme-map.js', os.path.getsize('js/viseme-map.js'), 'bytes')
