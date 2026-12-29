"""第5层：偏一厘米。示范遍遍都顺，学出来的手臂就没见过走偏的样子，一偏就回不来。
u 是离杯子还差多少（负的，走到 0 就到了），v 是偏了多少，都是厘米。"""
import math
from common import rng, gauss

TOL = 1.0                  # 夹爪张开 8 厘米，杯子粗 5.9，一边只留 1 厘米：偏出 1 厘米就蹭到杯子
START, H, TMAX = -14.0, 0.5, 60
clip = lambda x, a, b: a if x < a else b if x > b else x


def human(u, v):           # 老手怎么做：先对准，再靠近；已经很近了还偏着，就先退开一点
    if math.hypot(u, v) < 0.3: return (0.0, 0.0, 1.0)                       # 合爪
    dv = clip(-0.4 * v, -0.5, 0.5)
    if abs(v) > 0.8 and u > -4: return (-0.5, dv, 0.0)                      # 退一步
    if abs(v) > 0.8: return (0.2, dv, 0.0)                                  # 边对准边慢慢往前
    return (clip(-0.4 * u, -0.6, 0.6), dv, 0.0)


def demo(seed, bump=None):                                                   # 录一遍：每一步存“在哪、怎么动”
    r = rng(seed); u, v = START + 0.4 * gauss(r), 0.12 * gauss(r); D = []; hold = 0
    for t in range(TMAX):
        if bump and t == bump[0]: v += bump[1]
        a = human(u, v); D.append((u, v) + a)
        if a[2]: hold += 1
        if hold == 3: break
        u += a[0] + 0.02 * gauss(r); v += a[1] + 0.02 * gauss(r)
    return D


def policy(D, u, v):       # 学出来的：翻一遍示范，越像的那一帧说话越响，照它们当时的动作做
    s = 0.0; a = [0.0, 0.0, 0.0]
    for d in D:
        w = math.exp(-((d[0] - u) ** 2 + (d[1] - v) ** 2) / (2 * H * H)); s += w
        for i in (0, 1, 2): a[i] += w * d[2 + i]
    return (a[0] / s, a[1] / s, a[2] / s) if s > 0 else (0.0, 0.0, 0.0)


def roll(act, seed, bump=0.0, when=8, noise=0.02):                           # 放它自己走一遍；第 when 步被推开 bump 厘米
    r = rng(seed); u, v = START + 0.4 * gauss(r), 0.12 * gauss(r); P = [(u, v)]
    for t in range(TMAX):
        if bump and t == when: v += bump; P[-1] = (u, v)
        a = act(u, v)
        if a[2] > 0.5: break
        u += a[0] + noise * gauss(r); v += a[1] + noise * gauss(r); P.append((u, v))
    return P, abs(P[-1][0]) < TOL and abs(P[-1][1]) < TOL and a[2] > 0.5


def side(r, lo=1.0, hi=3.5):                                                 # 往哪边推、推多远
    b = lo + (hi - lo) * r(); return b if r() < 0.5 else -b


def takeover(D, seed, lo=1.0, hi=3.5, at=0.8):                               # 让它自己走，走偏 at 厘米就由人接手，从那儿开始录
    r = rng(seed); b = side(r, lo, hi); act = lambda u, v: policy(D, u, v)
    P, ok = roll(act, seed + 7, b); i = next((k for k, p in enumerate(P) if abs(p[1]) > at), None)
    if i is None: return P, []
    u, v = P[i]; N = []; hold = 0
    for t in range(TMAX):
        a = human(u, v); N.append((u, v) + a)
        if a[2]: hold += 1
        if hold == 3: break
        u += a[0] + 0.02 * gauss(r); v += a[1] + 0.02 * gauss(r)
    return P[:i + 1], N


def base(n, s0=100): return [d for k in range(n) for d in demo(s0 + k)]
def fixed(D, n, s0=900):
    out = list(D); E = [takeover(D, s0 + k) for k in range(n)]
    for _, N in E: out += N
    return out, E


def score(D, bump, n=200, s0=5000):                                          # 放 n 回，成了几回
    act = lambda u, v: policy(D, u, v); c = 0
    for k in range(n):
        r = rng(s0 + k); b = bump if r() < 0.5 else -bump; c += roll(act, s0 + 1000 + k, b)[1]
    return c


def offline(D, n=5, s0=300):                                                 # 考卷：没学过的 n 遍示范，一帧一帧问它，平均差多少厘米
    e = [math.dist(policy(D, d[0], d[1])[:2], d[2:4]) for k in range(n) for d in demo(s0 + k)]; return sum(e) / len(e), len(e)


BUMPED = {2: (9, 1.8), 5: (12, -2.4), 8: (7, 2.8)}                          # 十遍里这三遍，半路被碰过，又救回来了


def dump():
    A = base(10); K = [demo(100 + k, BUMPED.get(k)) for k in range(10)]; o = []; f = lambda D: [float(v) for d in D for v in d]
    for D in [A[:120]] + K: o += f(D)
    E = [takeover(A, 900 + k) for k in range(12)]
    for P, N in E: o += f(P) + f(N)
    C = A + [d for _, N in E[:10] for d in N]
    for D in (A, base(60), C): o += [offline(D)[0]] + [score(D, b, 60) for b in (0, 1, 1.5, 2, 3)]
    for i in range(9):
        for v in range(-4, 5): o += list(policy(C, -15 + 2 * i, v))
    for k in range(6):
        P, ok = roll(lambda u, v: policy(C, u, v), 7000 + k, k - 2.5); o += f(P) + [float(ok)]
    return o


if __name__ == '__main__':
    A = base(10); print('10 遍示范 %d 帧，最偏 %.2f 厘米' % (len(A), max(abs(d[1]) for d in A)), ' 走到半路以后最偏 %.2f' % max(abs(d[1]) for d in A if d[0] > -11))
    B = base(60); C, E = fixed(A, 10); print('再录 50 遍一样的 %d 帧；从走偏处接手 10 段，多了 %d 帧，占 %.0f%%' % (len(B), len(C) - len(A), 100 * (len(C) - len(A)) / len(C)))
    print('考卷上平均差：', ['%.4f' % offline(D)[0] for D in (A, B, C)], '帧数', offline(A)[1])
    for b in (0, .5, 1, 1.5, 2, 3, 4): print('推开 %.1f：' % b, [score(D, b) for D in (A, B, C)], ' 老手 ', sum(roll(human, 6000 + k, b if k % 2 else -b)[1] for k in range(200)))
    P, ok = roll(lambda u, v: policy(A, u, v), 5001, 2.0); print('推开 2 厘米的一回：', ok, ' '.join('%.1f' % p[1] for p in P))
    P, ok = roll(lambda u, v: policy(C, u, v), 5001, 2.0); print('补过以后：', ok, ' '.join('%.1f' % p[1] for p in P))
    print('补几段：', [(n, score(A + [d for _, N in fixed(A, n)[1] for d in N], 2.0)) for n in (0, 1, 2, 3, 5, 10, 20, 40)])
    K = [demo(100 + k, BUMPED.get(k)) for k in range(10)]; keep = [d for k in K for d in k]; drop = [d for i, k in enumerate(K) if i not in BUMPED for d in k]
    print('三遍不顺的留着：', len(keep), [score(keep, b) for b in (0, 1, 2, 3)], ' 删掉：', len(drop), [score(drop, b) for b in (0, 1, 2, 3)])
    print('每步 99%%：走 25、100、300 步还在路上 %.3f %.3f %.3f；每步三成把握回来：%.3f' % (.99 ** 25, .99 ** 100, .99 ** 300, .3 / .31))
