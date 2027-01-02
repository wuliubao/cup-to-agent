"""第4层：照着学。五十遍示范，一遍只挑夹爪合上的那一刻：题目是杯子在哪（两个数），答案是四个关节各几度。
一张小网络照着学：猜，看差多少，往回改一点，改两千轮。学完了，拿桌上 425 个位置挨个考它。
网络里只用加减乘除和开方，加的顺序也写死了，所以和页面里的 JS 一位都不差。"""
import math
import numpy as np
from common import rng, gauss
from layer2 import grip
from layer3 import ik

Z, PITCH, TOL = 4.6, -65.0, 1.0                        # 夹在多高，夹爪朝哪；夹爪离该在的地方不到 1 厘米，算抓得着
LO, HI = (16.0, -12.0), (32.0, 12.0)                   # 杯子会摆在哪一块：往前 16 到 32 厘米，左右各 12 厘米
GRID = [(float(x), float(y)) for x in range(16, 33) for y in range(-12, 13)]      # 一厘米一块，425 块
SPOT = {1: [(24, 0)], 5: [(24, 0), (19, -8), (19, 8), (29, -8), (29, 8)],
        10: [(18, -10), (18, 0), (18, 10), (24, -11), (24, -4), (24, 4), (24, 11), (30, -10), (30, 0), (30, 10)],
        25: [(17.5 + 3.25 * i, -10.5 + 5.25 * j) for i in range(5) for j in range(5)]}
_r = rng(77); SPOT[50] = [(LO[0] + 16 * _r(), LO[1] + 24 * _r()) for _ in range(50)]      # 随手摆的五十处
HID, ROUNDS, RATE = 16, 2000, 0.01                     # 中间两层各几格，学几轮，一轮拧多少
KNOBS = 2 * HID + HID + HID * HID + HID + HID * 4 + 4  # 一共几个旋钮：388

rnd = lambda v, k: math.floor(v * k + 0.5) / k         # 杯子记到 0.1 毫米，角度记到 0.1 度（电机一格是 0.09 度）
def answer(x, y): return ik(x, y, Z, PITCH)[0][:4]     # 人把手臂摆过去，四个关节各几度
def hand(a): return grip([*a, 90.0, 70.0])             # 四个角度 → 两片夹爪中间在哪
def off(a, x, y): return math.dist(hand(a), (x, y, Z)) # 夹爪离该在的地方差几厘米


# ---------- 录示范：摆几个地方，一共录几遍 ----------
def demos(spots, n=50, seed=1, shake=0.15, jit=0.4, slip=(), far=5.0):      # shake 手抖几厘米；slip 哪几遍手滑了，滑出去 far 厘米
    r = rng(400 + seed); D = []
    for k in range(n):
        c = spots[k % len(spots)]; x = c[0] + jit * gauss(r); y = c[1] + jit * gauss(r); u = x + shake * gauss(r); v = y + shake * gauss(r)
        D.append([rnd(x, 100), rnd(y, 100)] + [rnd(a, 10) for a in answer(u, v + (far if k in slip else 0))])
    return D


def many(spots, n=50, F=5, seed=1, shake=0.15, jit=0.4, s0=0):             # 一遍里挑 F 帧：杯子没动，手臂也几乎没动
    r = rng(500 + seed + s0); D = []
    for k in range(n):
        c = spots[k % len(spots)]; x = c[0] + jit * gauss(r); y = c[1] + jit * gauss(r); u = shake * gauss(r); v = shake * gauss(r)
        for f in range(F):
            a, b = x + 0.02 * gauss(r), y + 0.02 * gauss(r); D.append([rnd(a, 100), rnd(b, 100)] + [rnd(q, 10) for q in answer(x + u + 0.02 * gauss(r), y + v + 0.02 * gauss(r))])
    return D


# ---------- 大小先统一：进来的除以桌子有多大，出去的减平均、除以一般差多少 ----------
def scale(D, raw=False):
    if raw: return [0.0] * 6, [1.0] * 6
    n = len(D); m = [(LO[0] + HI[0]) / 2, (LO[1] + HI[1]) / 2]; s = [(HI[0] - LO[0]) / 2, (HI[1] - LO[1]) / 2]
    for j in range(2, 6):
        t = 0.0
        for d in D: t += d[j]
        t /= n; q = 0.0
        for d in D: q += (d[j] - t) * (d[j] - t)
        m.append(t); s.append(math.sqrt(q / n))
    return m, s


# ---------- 网络：2 → 16 → 16 → 4 ----------
def mul(A, B):                                         # 矩阵乘法，一项一项按顺序加
    C = np.zeros((A.shape[0], B.shape[1]))
    for k in range(A.shape[1]): C += A[:, k:k + 1] * B[k:k + 1, :]
    return C


def tot(A):
    s = np.zeros(A.shape[1])
    for row in A: s += row
    return s


def bend(z): r = 1 / np.sqrt(1 + z * z); return z * r, r * r * r            # 压一压：再大也不超过 1。顺带算出坡度


def start(seed):                                       # 旋钮一开始随便拧
    r = rng(900 + seed); n = [2, HID, HID, 4]
    return [np.array([[(2 * r() - 1) * math.sqrt(3 / n[i]) for _ in range(n[i + 1])] for _ in range(n[i])]) for i in range(3)] + [np.zeros(n[i + 1]) for i in range(3)]


def think(P, X):                                       # 想：两个数进去，四个数出来
    a, _ = bend(mul(X, P[0]) + P[3]); b, _ = bend(mul(a, P[1]) + P[4]); return mul(b, P[2]) + P[5]


def learn(D, seed=1, rounds=ROUNDS, raw=False, keep=()):                    # 学：猜，看差多少，每个旋钮往回拧一点
    m, s = scale(D, raw); A = np.array(D, float); X = (A[:, :2] - np.array(m[:2])) / np.array(s[:2]); Y = (A[:, 2:] - np.array(m[2:])) / np.array(s[2:])
    P = start(seed); M = [np.zeros_like(p) for p in P]; V = [np.zeros_like(p) for p in P]; c1 = c2 = 1.0; S = {}; loss = []
    for t in range(1, rounds + 1):
        if t - 1 in keep: S[t - 1] = [p.copy() for p in P]
        a, da = bend(mul(X, P[0]) + P[3]); b, db = bend(mul(a, P[1]) + P[4]); d = mul(b, P[2]) + P[5] - Y; loss.append(d); d = d * (2 / Y.size)
        g2 = mul(b.T, d); h2 = tot(d); d = mul(d, P[2].T) * db; g1 = mul(a.T, d); h1 = tot(d); d = mul(d, P[1].T) * da; G = [mul(X.T, d), g1, g2, tot(d), h1, h2]
        c1 *= 0.9; c2 *= 0.999; k = RATE * (1 - 0.9 * t / rounds) / (1 - c1)
        for i in range(6): M[i] = 0.9 * M[i] + 0.1 * G[i]; V[i] = 0.999 * V[i] + 0.001 * G[i] * G[i]; P[i] = P[i] - k * M[i] / (np.sqrt(V[i] / (1 - c2)) + 1e-8)
    S[rounds] = P; return {'P': P, 'm': m, 's': s, 'S': S}


def ask(N, XY, P=None):                                # 问它：杯子在这儿，四个关节该几度
    m, s = N['m'], N['s']; return think(P or N['P'], (np.array(XY, float) - np.array(m[:2])) / np.array(s[:2])) * np.array(s[2:]) + np.array(m[2:])


def table(N, P=None): return [off(a, x, y) for a, (x, y) in zip(ask(N, GRID, P), GRID)]      # 425 个位置，各差几厘米
def share(E): return sum(e < TOL for e in E) / len(E)
def mean(a): return sum(a) / len(a)
def exam(N, D, P=None): return 10 * mean([math.dist(hand(a), hand(d[2:])) for a, d in zip(ask(N, [d[:2] for d in D], P), D)])      # 和人当时的样子比，夹爪差几毫米


# ---------- 死背的：翻最像的那一帧，照抄 ----------
def copy(D, x, y): return min(D, key=lambda d: (d[0] - x) ** 2 + (d[1] - y) ** 2)[2:]
def exam_copy(T, D): return 10 * mean([math.dist(hand(copy(T, d[0], d[1])), hand(d[2:])) for d in D])
def table_copy(T): return [off(copy(T, x, y), x, y) for x, y in GRID]


# ---------- 三张考卷：按帧抽，按段抽，摆到没教过的地方 ----------
def paper(how, F=5, n=50, seed=1):                     # 返回：拿来教的，拿来考的
    D = many(SPOT[5], n, F, seed)
    if how == 'frame': return [d for i, d in enumerate(D) if i % F != 2], [d for i, d in enumerate(D) if i % F == 2]
    if how == 'take': return [d for i, d in enumerate(D) if i // F < n * 4 // 5], [d for i, d in enumerate(D) if i // F >= n * 4 // 5]
    return D, many([(LO[0] + 16 * r(), LO[1] + 24 * r()) for r in [rng(600 + seed)] for _ in range(10)], 10, F, seed, s0=50)


# ---------- 轮流当考题：分五堆，拿四堆教，考剩下那一堆，看哪几遍差得离谱 ----------
def turns(D, seed=1, folds=5):
    e = [0.0] * len(D)
    for f in range(folds):
        N = learn([d for i, d in enumerate(D) if i % folds != f], seed); I = [i for i in range(len(D)) if i % folds == f]
        for i, a in zip(I, ask(N, [D[i][:2] for i in I])): e[i] = math.dist(hand(a), hand(D[i][2:]))
    return e


# ---------- 五处外面拉一圈绳子：圈里是夹在示范中间的，圈外是伸到外头的 ----------
def rope(D):
    P = sorted(set((d[0], d[1]) for d in D)); side = lambda o, a, b: (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
    def half(Q):
        L = []
        for p in Q:
            while len(L) > 1 and side(L[-2], L[-1], p) <= 0: L.pop()
            L.append(p)
        return L[:-1]
    return half(P) + half(P[::-1])


def within(H, x, y): return all((b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]) >= 0 for a, b in zip(H, H[1:] + H[:1]))
def inout(D, E):                                       # 圈里几块、抓得着几块；圈外几块、抓得着几块
    H = rope(D); I = [within(H, x, y) for x, y in GRID]; return [sum(I), sum(i and e < TOL for i, e in zip(I, E)), len(I) - sum(I), sum(not i and e < TOL for i, e in zip(I, E))]


MINE = SPOT[10]                                        # 小实验 1：十处的一种摆法
SLIP = (8, 23, 37)                                     # 小实验 2：这三遍手滑了，夹爪往左滑出去 5 厘米
STOPS = [0, 1, 2, 3, 5, 7, 10, 14, 20, 30, 40, 60, 80, 100, 140, 200, 300, 400, 600, 800, 1000, 1400, 2000]      # 滑块停在哪几轮


def dump():
    flat = lambda a: [float(v) for p in a for v in p]; w = lambda N: [float(v) for p in N['P'] for v in np.ravel(p)]; o = flat(SPOT[50]) + flat([answer(x, y) for x, y in GRID])
    for p in (1, 5, 10, 25, 50): D = demos(SPOT[p], 50, 18); N = learn(D, 18, keep=set(STOPS)); o += flat(D) + N['m'] + N['s'] + w(N) + table(N) + [exam(N, D)] + flat(ask(N, [(24, 5), (18.3, -7.7)])) + [share(table(N, N['S'][k])) for k in STOPS] + inout(D, table(N))
    for p, n, sh in ((5, 200, 0.15), (10, 50, 0.5), (10, 200, 0.5)): D = demos(SPOT[p], n, 18, sh); N = learn(D, 18); o += w(N) + [share(table(N)), exam(N, D)]
    N = learn(demos(SPOT[50], 50, 18), 18, raw=True); o += w(N) + table(N)
    for h in ('frame', 'take', 'new'): T, Q = paper(h, seed=18); N = learn(T, 18); o += flat(Q) + w(N) + [exam(N, Q), exam_copy(T, Q), 10 * mean(table(N)), share(table(N)), 10 * mean(table_copy(T)), share(table_copy(T))]
    D = demos(SPOT[50], 50, 7, slip=SLIP); e = turns(D, 7); o += e
    for gone in ((), [i for i in range(50) if e[i] > 2], SLIP): N = learn([d for i, d in enumerate(D) if i not in gone], 7); o += w(N) + [share(table(N))]
    D = demos(MINE, 50, 18); N = learn(D, 18, 20000, keep={2000, 5000, 10000}); o += w(N) + [v for k in (2000, 5000, 10000, 20000) for v in (share(table(N, N['S'][k])), exam(N, D, N['S'][k]))]
    return o


def average(seeds=range(1, 41)):                       # 慢，两核要十几分钟：换四十个起点，各重录、重学一回
    from multiprocessing import Pool
    J = [(p, n, sh, sd) for sd in seeds for p, n, sh in [(p, n, 0.15) for n in (50, 200) for p in (1, 5, 10, 25, 50)] + [(10, 50, 0.5), (10, 200, 0.5), (25, 50, 0.5), (25, 200, 0.5)]]; R = {}
    with Pool() as pool:
        for k, v in pool.imap_unordered(_one, J, 4): R.setdefault(k, []).append(v)
        for p, n, sh in sorted(R, key=lambda k: (k[2], k[1], k[0])): V = R[p, n, sh]; print('手抖 %.1f 毫米，%2d 处一共 %3d 遍：抓得着 %.0f%%（最差 %.0f%%，最好 %.0f%%），平均差 %.1f 毫米' % (10 * sh, p, n, *(100 * f([v[0] for v in V]) for f in (mean, min, max)), 10 * mean([v[1] for v in V])))
        V = [v[2] for v in R[5, 50, 0.15]]; print('五处：圈里 %.0f%%，圈外 %.0f%%' % tuple(100 * mean([v[i + 1] / v[i] for v in V]) for i in (0, 2)))
        for nm, f in (('考卷', _papers), ('统一大小', _raw), ('手滑', _slip), ('学过头', _over), ('留最后十遍当考题：轮着录，一处录完再换', _last)): V = pool.map(f, seeds, 1); print(nm, [round(mean([v[i] for v in V]), 1) for i in range(len(V[0]))])


def _one(a): p, n, sh, sd = a; D = demos(SPOT[p], n, sd, sh); E = table(learn(D, sd)); return (p, n, sh), (share(E), mean(E), inout(D, E))
def _papers(sd):
    o = []
    for h in ('frame', 'take', 'new'): T, Q = paper(h, seed=sd); N = learn(T, sd); o += [exam(N, Q), exam_copy(T, Q)]
    E, C = table(N), table_copy(T); return o + [10 * mean(E), 100 * share(E), 10 * mean(C), 100 * share(C)]
def _raw(sd): D = demos(SPOT[50], 50, sd); return [100 * share(table(learn(D, sd))), 100 * share(table(learn(D, sd, raw=True)))]
def _slip(sd):
    D = demos(SPOT[50], 50, sd, slip=SLIP); e = turns(D, sd); F = [i for i in range(50) if e[i] > 2]; run = lambda D: 100 * share(table(learn(D, sd)))
    return [run(demos(SPOT[50], 50, sd)), run(D), len(F), sum(i in F for i in SLIP), run([d for i, d in enumerate(D) if i not in F]), run([d for i, d in enumerate(D) if i not in SLIP])]
def _last(sd):                                          # 一共五十遍，留最后录的十遍：考卷上差几毫米，桌上抓得着百分之几
    o = []
    for L in ([SPOT[5][k % 5] for k in range(50)], [SPOT[5][k // 10] for k in range(50)]): D = demos(L, 50, sd); N = learn(D[:40], sd); o += [exam(N, D[40:]), 100 * share(table(N))]
    return o
def _over(sd): D = demos(MINE, 50, sd); a, b = learn(D, sd), learn(D, sd, 20000); return [100 * share(table(a)), exam(a, D), 10 * mean(table(a)), 100 * share(table(b)), exam(b, D), 10 * mean(table(b))]


if __name__ == '__main__':
    import sys
    if 'all' in sys.argv: average(); sys.exit()
    print('旋钮 %d 个；425 个位置都够得着：%s；杯子在 (24, 5)，答案是' % (KNOBS, all(ik(x, y, Z, PITCH)[1] for x, y in GRID)), [round(a, 1) for a in answer(24, 5)])
    D = demos(SPOT[5], 50, 18); N = learn(D, 18, keep=set(STOPS)); print('五处各十遍，学几轮：', ' '.join('%d 轮 %.1f 毫米 %.0f%%' % (k, exam(N, D, N['S'][k]), 100 * share(table(N, N['S'][k]))) for k in (0, 10, 100, 600, 2000)))
    for n in (50, 200):
        for p in (1, 5, 10, 25, 50): D = demos(SPOT[p], n, 18); N = learn(D, 18); E = table(N); a, b, c, d = inout(D, E); print('%2d 处一共 %3d 遍：教过的差 %.1f 毫米，425 块里抓得着 %d 块（%.0f%%），圈里 %d/%d，圈外 %d/%d' % (p, n, exam(N, D), sum(e < TOL for e in E), 100 * share(E), b, a, d, c))
    N = learn(demos(SPOT[1], 50, 18), 18); print('全摆正中，杯子挪到左边 5 厘米，夹爪去了', [round(v, 1) for v in hand(ask(N, [(24, 5)])[0])])
    D = demos(SPOT[50], 50, 18); m, s = scale(D); N = learn(D, 18, raw=True); H = [hand(a) for a in ask(N, GRID)]; print('平均', [round(v, 1) for v in m], '一般差', [round(v, 1) for v in s], '；没统一：抓得着 %.1f%%，425 个位置夹爪都去了' % (100 * share(table(N))), [round(v, 1) for v in H[0]], [round(v, 1) for v in H[-1]])
    for h, nm in (('frame', '按帧抽'), ('take', '按段抽'), ('new', '摆到没教过的地方')): T, Q = paper(h, seed=18); N = learn(T, 18); print('%s：网络差 %.1f 毫米，死背的差 %.1f 毫米' % (nm, exam(N, Q), exam_copy(T, Q)))
    print('真相：网络平均差 %.1f 毫米，抓得着 %.0f%%；死背的 %.1f 毫米，%.0f%%' % (10 * mean(table(N)), 100 * share(table(N)), 10 * mean(table_copy(T)), 100 * share(table_copy(T))))
    D = demos(SPOT[50], 50, 7, slip=SLIP); e = turns(D, 7); F = [i for i in range(50) if e[i] > 2]; print('三遍手滑：圈出来 %d 遍' % len(F), F, '；没滑、滑了、全删、只删三遍：', [round(100 * share(table(learn(d, 7)))) for d in (demos(SPOT[50], 50, 7), D, [d for i, d in enumerate(D) if i not in F], [d for i, d in enumerate(D) if i not in SLIP])])
    D = demos(MINE, 50, 18); N = learn(D, 18, 20000, keep={1000, 2000, 5000, 10000}); print('一直学下去：', ' '.join('%d 轮 教过的 %.1f 毫米，桌上 %.0f%%；' % (k, exam(N, D, N['S'][k]), 100 * share(table(N, N['S'][k]))) for k in (1000, 2000, 5000, 10000, 20000)))
