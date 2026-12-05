#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
皓皓 Q 版 2D 矢量 Lottie 动画生成器（纯标准库，无第三方依赖）
生成 9 段动画 JSON：idle / happy / shy / sleepy / confused / clap / worried / listening / speaking
分层矢量：头、眼睛、眉毛、嘴、腮红、手臂+手、身体、腿，关键帧驱动骨骼动作。
运行：python tools/gen_lottie.py  -> 输出到 assets/lottie/
"""
import json, os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'assets', 'lottie')
os.makedirs(OUT, exist_ok=True)
FR = 30

# ---- 低饱和暖色调（柔和不刺眼，适配长辈） ----
SKIN  = [0.969, 0.824, 0.722, 1]   # 肤色
HAIR  = [0.290, 0.216, 0.157, 1]   # 深棕头发/眼睛
COAT  = [0.498, 0.659, 0.788, 1]   # 柔和蓝棒球外套
PANTS = [0.353, 0.420, 0.478, 1]   # 深色裤子
MOUTH = [0.624, 0.310, 0.310, 1]   # 嘴
BLUSH = [0.910, 0.663, 0.627, 1]   # 腮红


def st(v):
    return {"a": 0, "k": v}


def anim(pairs):
    """关键帧：pairs = [(frame, value), ...]"""
    keys = []
    for i, (t, v) in enumerate(pairs):
        val = v if isinstance(v, list) else [v]
        k = {"t": t, "s": val}
        if i < len(pairs) - 1:
            nv = pairs[i + 1][1]
            k["e"] = nv if isinstance(nv, list) else [nv]
            n = len(val)
            k["i"] = {"x": [0.42] * n, "y": [1.0] * n}
            k["o"] = {"x": [0.58] * n, "y": [0.0] * n}
        keys.append(k)
    return {"a": 1, "k": keys}


def tr(name="tr"):
    return {"ty": "tr", "p": st([0, 0]), "a": st([0, 0]),
            "s": st([100, 100]), "r": st(0), "o": st(100),
            "sk": st(0), "sa": st(0), "nm": name}


def grp(name, shape_item, color):
    return {"ty": "gr", "it": [
        shape_item,
        {"ty": "fl", "c": st(color), "o": st(100), "r": 1, "nm": "fill"},
        tr()
    ], "nm": name}


def ellipse(w, h, p=(0, 0)):
    return {"ty": "el", "d": 1, "s": st([w, h]), "p": st(list(p)), "nm": "e"}


def rect(w, h, r, p=(0, 0)):
    return {"ty": "rc", "d": 1, "s": st([w, h]), "p": st(list(p)), "r": st(r), "nm": "r"}


def layer(ind, name, shape_item, color, total, o=None, r=None, p=None, s=None):
    return {
        "ddd": 0, "ind": ind, "ty": 4, "nm": name, "sr": 1,
        "ks": {"o": o or st(100), "r": r or st(0),
               "p": p or st([0, 0, 0]), "a": st([0, 0, 0]),
               "s": s or st([100, 100, 100])},
        "ao": 0, "shapes": [grp(name, shape_item, color)],
        "ip": 0, "op": total, "st": 0, "bm": 0
    }


def arm_layer(ind, name, shoulder, total, r=None):
    """手臂+手合成一层，绕肩部旋转，挥手/拍手时手跟随"""
    arm_g = {"ty": "gr", "it": [
        grp("arm", rect(26, 80, 13, (0, 40)), COAT),
        grp("hand", ellipse(30, 30, (0, 84)), SKIN),
        tr()
    ], "nm": name + "G"}
    return {
        "ddd": 0, "ind": ind, "ty": 4, "nm": name, "sr": 1,
        "ks": {"o": st(100), "r": r or st(0),
               "p": st([shoulder[0], shoulder[1], 0]), "a": st([0, 0, 0]),
               "s": st([100, 100, 100])},
        "ao": 0, "shapes": [arm_g],
        "ip": 0, "op": total, "st": 0, "bm": 0
    }


def base(total):
    """返回皓皓基础分层（ind 越小越靠前/上层）"""
    L = {}
    L['blushL'] = layer(1, 'blushL', ellipse(26, 13), BLUSH, total, o=st(0))
    L['blushR'] = layer(2, 'blushR', ellipse(26, 13), BLUSH, total, o=st(0))
    L['mouth']  = layer(3, 'mouth',  ellipse(22, 9),  MOUTH, total, p=st([200, 204, 0]))
    L['eyeL']   = layer(4, 'eyeL',   ellipse(20, 25), HAIR,  total, p=st([168, 172, 0]))
    L['eyeR']   = layer(5, 'eyeR',   ellipse(20, 25), HAIR,  total, p=st([232, 172, 0]))
    L['browL']  = layer(6, 'browL',  ellipse(30, 6),  HAIR,  total, p=st([168, 148, 0]))
    L['browR']  = layer(7, 'browR',  ellipse(30, 6),  HAIR,  total, p=st([232, 148, 0]))
    L['hair']   = layer(8, 'hair',   ellipse(154, 76), HAIR,  total, p=st([200, 110, 0]))
    L['armL']   = arm_layer(9, 'armL', (145, 248), total, r=st(8))
    L['armR']   = arm_layer(10, 'armR', (255, 248), total, r=st(-8))
    L['head']   = layer(11, 'head',  ellipse(150, 142), SKIN, total, p=st([200, 160, 0]))
    L['earL']   = layer(12, 'earL',  ellipse(18, 28),  SKIN,  total, p=st([122, 172, 0]))
    L['earR']   = layer(13, 'earR',  ellipse(18, 28),  SKIN,  total, p=st([278, 172, 0]))
    L['body']   = layer(14, 'body',  rect(120, 105, 28), COAT,  total, p=st([200, 288, 0]))
    L['legs']   = layer(15, 'legs',  rect(76, 42, 14),  PANTS, total, p=st([200, 352, 0]))
    return L


def breathe(L, total, amp=3):
    for lay in L.values():
        p = lay['ks']['p']['k']
        if isinstance(p, list) and len(p) == 3:
            x, y, z = p
            lay['ks']['p'] = anim([(0, [x, y, 0]), (total // 2, [x, y - amp, 0]), (total, [x, y, 0])])


def blink(L, total, frame):
    for k in ('eyeL', 'eyeR'):
        L[k]['ks']['s'] = anim([(0, [100, 100, 100]), (frame, [100, 100, 100]),
                                (frame + 2, [100, 15, 100]), (frame + 6, [100, 15, 100]),
                                (frame + 8, [100, 100, 100]), (total, [100, 100, 100])])


# ---------------- 9 段动画 ----------------
def a_idle():
    t = 90; L = base(t)
    breathe(L, t, 3)
    L['armR']['ks']['r'] = anim([(0, 0), (22, -22), (45, 6), (68, -22), (90, 0)])
    L['armL']['ks']['r'] = anim([(0, 8), (45, 12), (90, 8)])
    blink(L, t, 48)
    return t, L


def a_happy():
    t = 60; L = base(t)
    breathe(L, t, 4)
    L['mouth']['ks']['s'] = anim([(0, [100, 100, 100]), (15, [145, 190, 100]),
                                  (45, [145, 190, 100]), (60, [100, 100, 100])])
    L['armL']['ks']['r'] = anim([(0, 8), (15, 35), (30, 8), (45, 35), (60, 8)])
    L['armR']['ks']['r'] = anim([(0, -8), (15, -35), (30, -8), (45, -35), (60, -8)])
    L['body']['ks']['r'] = anim([(0, 0), (15, -3), (30, 3), (45, -3), (60, 0)])
    L['blushL']['ks']['o'] = anim([(0, 0), (15, 65), (45, 65), (60, 0)])
    L['blushR']['ks']['o'] = anim([(0, 0), (15, 65), (45, 65), (60, 0)])
    return t, L


def a_shy():
    t = 60; L = base(t)
    L['head']['ks']['r'] = anim([(0, 0), (25, 10), (45, 12), (60, 0)])
    L['head']['ks']['p'] = anim([(0, [200, 160, 0]), (25, [200, 168, 0]),
                                 (45, [200, 168, 0]), (60, [200, 160, 0])])
    L['armR']['ks']['r'] = anim([(0, -8), (25, -135), (45, -135), (60, -8)])
    L['blushL']['ks']['o'] = anim([(0, 0), (20, 100), (45, 100), (60, 0)])
    L['blushR']['ks']['o'] = anim([(0, 0), (20, 100), (45, 100), (60, 0)])
    L['eyeL']['ks']['s'] = anim([(0, [100, 100, 100]), (25, [100, 70, 100]),
                                 (45, [100, 70, 100]), (60, [100, 100, 100])])
    L['eyeR']['ks']['s'] = anim([(0, [100, 100, 100]), (25, [100, 70, 100]),
                                 (45, [100, 70, 100]), (60, [100, 100, 100])])
    return t, L


def a_sleepy():
    t = 75; L = base(t)
    breathe(L, t, 2)
    L['eyeL']['ks']['s'] = anim([(0, [100, 100, 100]), (25, [100, 25, 100]),
                                 (55, [100, 25, 100]), (75, [100, 100, 100])])
    L['eyeR']['ks']['s'] = anim([(0, [100, 100, 100]), (25, [100, 25, 100]),
                                 (55, [100, 25, 100]), (75, [100, 100, 100])])
    L['mouth']['ks']['s'] = anim([(0, [100, 100, 100]), (30, [125, 240, 100]),
                                  (55, [125, 240, 100]), (75, [100, 100, 100])])
    L['body']['ks']['r'] = anim([(0, 0), (30, 6), (55, 6), (75, 0)])
    L['head']['ks']['r'] = anim([(0, 0), (30, 8), (55, 8), (75, 0)])
    L['armL']['ks']['r'] = anim([(0, 8), (30, 14), (55, 14), (75, 8)])
    L['armR']['ks']['r'] = anim([(0, -8), (30, -14), (55, -14), (75, -8)])
    return t, L


def a_confused():
    t = 60; L = base(t)
    L['head']['ks']['r'] = anim([(0, 0), (18, -12), (45, -12), (60, 0)])
    L['browL']['ks']['r'] = anim([(0, 0), (18, -14), (45, -14), (60, 0)])
    L['browR']['ks']['r'] = anim([(0, 0), (18, 14), (45, 14), (60, 0)])
    blink(L, t, 22)
    L['mouth']['ks']['s'] = anim([(0, [100, 100, 100]), (18, [72, 100, 100]),
                                  (45, [72, 100, 100]), (60, [100, 100, 100])])
    return t, L


def a_clap():
    t = 45; L = base(t)
    breathe(L, t, 3)
    L['armL']['ks']['r'] = anim([(0, 8), (9, 38), (18, 8), (27, 38), (36, 8), (45, 8)])
    L['armR']['ks']['r'] = anim([(0, -8), (9, -38), (18, -8), (27, -38), (36, -8), (45, -8)])
    L['mouth']['ks']['s'] = anim([(0, [100, 100, 100]), (9, [130, 170, 100]),
                                  (18, [100, 100, 100]), (27, [130, 170, 100]),
                                  (36, [100, 100, 100]), (45, [100, 100, 100])])
    L['body']['ks']['r'] = anim([(0, 0), (12, -2), (24, 2), (36, -2), (45, 0)])
    return t, L


def a_worried():
    t = 60; L = base(t)
    L['browL']['ks']['r'] = anim([(0, 0), (20, 20), (45, 20), (60, 0)])
    L['browR']['ks']['r'] = anim([(0, 0), (20, -20), (45, -20), (60, 0)])
    L['eyeL']['ks']['s'] = anim([(0, [100, 100, 100]), (20, [100, 82, 100]),
                                 (45, [100, 82, 100]), (60, [100, 100, 100])])
    L['eyeR']['ks']['s'] = anim([(0, [100, 100, 100]), (20, [100, 82, 100]),
                                 (45, [100, 82, 100]), (60, [100, 100, 100])])
    L['mouth']['ks']['p'] = anim([(0, [200, 204, 0]), (20, [200, 208, 0]),
                                  (45, [200, 208, 0]), (60, [200, 204, 0])])
    L['mouth']['ks']['s'] = anim([(0, [100, 100, 100]), (20, [85, 55, 100]),
                                  (45, [85, 55, 100]), (60, [100, 100, 100])])
    return t, L


def a_listening():
    t = 60; L = base(t)
    L['body']['ks']['r'] = anim([(0, 0), (20, 5), (40, 5), (60, 0)])
    L['head']['ks']['p'] = anim([(0, [200, 160, 0]), (20, [200, 164, 0]),
                                 (40, [200, 164, 0]), (60, [200, 160, 0])])
    L['earL']['ks']['s'] = anim([(0, [100, 100, 100]), (15, [112, 112, 100]),
                                 (30, [100, 100, 100]), (45, [112, 112, 100]),
                                 (60, [100, 100, 100])])
    L['earR']['ks']['s'] = anim([(0, [100, 100, 100]), (15, [100, 100, 100]),
                                 (30, [112, 112, 100]), (45, [100, 100, 100]),
                                 (60, [100, 100, 100])])
    L['eyeL']['ks']['s'] = anim([(0, [100, 100, 100]), (30, [100, 108, 100]), (60, [100, 100, 100])])
    L['eyeR']['ks']['s'] = anim([(0, [100, 100, 100]), (30, [100, 108, 100]), (60, [100, 100, 100])])
    return t, L


def a_speaking():
    t = 30; L = base(t)
    L['mouth']['ks']['s'] = anim([(0, [100, 100, 100]), (7, [118, 185, 100]),
                                  (14, [100, 115, 100]), (21, [118, 170, 100]),
                                  (30, [100, 100, 100])])
    L['body']['ks']['r'] = anim([(0, 0), (10, -2), (20, 2), (30, 0)])
    return t, L


ANIMS = {
    'idle': a_idle, 'happy': a_happy, 'shy': a_shy,
    'sleepy': a_sleepy, 'confused': a_confused, 'clap': a_clap,
    'worried': a_worried, 'listening': a_listening, 'speaking': a_speaking
}

for name, fn in ANIMS.items():
    total, L = fn()
    layers = [L[k] for k in sorted(L, key=lambda x: L[x]['ind'])]
    data = {
        "v": "5.12.2", "fr": FR, "ip": 0, "op": total,
        "w": 400, "h": 400, "nm": "haohao-" + name,
        "ddd": 0, "assets": [], "layers": layers, "markers": []
    }
    path = os.path.join(OUT, name + '.json')
    with open(path, 'w', encoding='utf-8') as f:
        json.dump(data, f, ensure_ascii=False, separators=(',', ':'))
    print('%-10s %2d帧  %6d bytes' % (name, total, os.path.getsize(path)))

print('生成完成 ->', OUT)
