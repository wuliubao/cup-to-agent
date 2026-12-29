"""第2层：−0.2 到 1968。模型吐出来的一个数，过几道手，才变成电机要转到的那一格；读回来，又变回一个小数。
还原、限幅、换成格、读回来的算法，和 LeRobot（28f77e9）一样：normalize_processor.py、robots/utils.py、motors_bus.py。"""
import math
from common import rng
from layer1 import fk, D, PX, R0, Z0, L, A, LIM

FPS = 30
TICK = 4095 / 360                                      # 一度是多少格。电机一圈 4096 格，编号 0 到 4095
CAP = 5.0                                              # 剪刀：一步最多转几度（LeRobot 里叫 max_relative_target，默认不开）
FAST = 270.0                                           # 电机最快一秒转几度：厂家写的 60 度要 0.222 秒
# 标定表：每颗电机从一头掰到另一头，最小和最大的格。转腕能转整圈；夹爪用 0 到 100，不用度
CAL = [(774, 3276), (921, 3195), (897, 3099), (931, 3091), (0, 4095), (2036, 3512)]
REST = [-8, 4, 4, 2, 0, 0]                             # 停稳以后各差几格：底座被电线往左拽，肩、肘、腕被自己的重量往下坠
HOME = [0.0, -62.0, 72.0, 62.0, 90.0, 60.0]
GA, GB = 15.4, 2.1                                     # 杯子中心在手腕前面多远、离不动的那片夹爪偏多少


# ---------- 四把尺子之间换来换去 ----------
def undo(v, mean, std): return v * std + mean          # 还原：平均和一般差多少（ACT、SmolVLA、π0）
def make(d, mean, std): return (d - mean) / std        # 训练时反过来做的
def undo_mm(v, lo, hi): return (v + 1) / 2 * (hi - lo) + lo      # 还原：最小和最大（扩散）
def clip(goal, now, cap=CAP): return now + max(-cap, min(cap, goal - now))


def to_tick(d, cal, i=0):                              # 度 → 格；夹爪是 0 到 100 → 格。小数直接丢掉
    lo, hi = cal
    if i == 5: return int(max(0.0, min(100.0, d)) / 100 * (hi - lo) + lo)
    return int(d * 4095 / 360 + (lo + hi) / 2)


def to_deg(t, cal, i=0):                               # 格 → 度
    lo, hi = cal
    if i == 5: return (max(lo, min(hi, t)) - lo) / (hi - lo) * 100
    return (t - (lo + hi) / 2) * 360 / 4095


def chain(v, now=0.0, cap=CAP, mean=0.0, std=30.0, cal=CAL[0], off=REST[0]):      # 一个数走完六站
    d = undo(v, mean, std); c = d if cap is None else clip(d, now, cap); x = c * 4095 / 360 + sum(cal) / 2; t = int(x); r = t + off; b = to_deg(r, cal)
    return [v, d, c, x, float(t), float(r), b, make(b, mean, std)]


# ---------- 五十段示范：底座左右各一半，数出每个关节的平均和一般差多少 ----------
def reach(R, z=4.6, pitch=-75.0):                      # 夹爪中间伸到离底座转轴 R、高 z：肩、肘、腕各几度
    t = pitch * D; wr = R - GA * math.cos(t) - R0; wz = z - GA * math.sin(t) - Z0; d = math.hypot(wr, wz)
    b = -math.acos(max(-1, min(1, (d * d - L[0] ** 2 - L[1] ** 2) / (2 * L[0] * L[1]))))
    t1 = math.atan2(wz, wr) - math.atan2(L[1] * math.sin(b), L[0] + L[1] * math.cos(b)); q2 = A[0] - t1 / D; q3 = A[1] - (t1 + b) / D - q2
    return [q2, q3, -pitch - q2 - q3]


def smooth(u): u = max(0.0, min(1.0, u)); return u * u * (3 - 2 * u)


def demo(base, R, z=4.6, roll=90.0, T=60, go=45):      # 一段示范：先伸过去，再合夹爪
    end = [base] + reach(R, z) + [roll]; Q = []
    for t in range(T):
        u = smooth(t / (go - 1)); Q.append([a + (b - a) * u for a, b in zip(HOME, end)] + [60 - 22 * smooth((t - go) / (T - 1 - go))])
    return Q


def demos(seed=2, n=25, z=4.6, r0=17.0, r1=24.0):
    r = rng(seed); W = [(10 + 2 * i + 2 * r(), r0 + (r1 - r0) * r(), 80 + 20 * r()) for i in range(n)]
    s = [smooth(t / 44) for t in range(60)]; k = 30 / math.sqrt(sum(w[0] ** 2 for w in W) / n * sum(v * v for v in s) / 60)      # 把左右的幅度调到“一般差 30 度”
    return [demo(q * k * a, R, z, o) for a, R, o in W for q in (-1, 1)]


def table(E):                                          # 每个关节：平均、一般差多少、最小、最大
    F = [q for e in E for q in e]; n = len(F); out = []
    for i in range(6):
        c = [q[i] for q in F]; m = sum(c) / n; out.append([m, math.sqrt(sum((v - m) ** 2 for v in c) / n), min(c), max(c)])
    return out


def hist(E, i=0, lo=-70.0, w=5.0, n=28):               # 示范里这个关节朝哪儿的时候多
    c = [0] * n
    for e in E:
        for q in e:
            k = int((q[i] - lo) / w)
            if 0 <= k < n: c[k] += 1
    return c


# ---------- 限幅：大动作要剪成几步 ----------
def steps(goal, now=0.0, cap=CAP, most=200):
    q, cut = [now], 0
    while abs(q[-1] - goal) > 1e-9 and len(q) <= most:
        c = clip(goal, q[-1], cap); cut += abs(c - goal) > 1e-4; q.append(c)
    return q, cut


# ---------- 标定：一头少掰几度，中点就歪一半 ----------
def short(d): lo, hi = CAL[0]; hi = hi - int(d * TICK + .5); return lo, hi, (lo + hi) / 2


# ---------- 六个一起来：一趟六个数，一秒三十趟 ----------
TAB = table(demos())
CUP = 20.0                                             # 杯子在右边 20 度的方向，离转轴 21 厘米
PATH = demo(CUP, 21.0)


def grip(q):                                           # 两片夹爪中间在哪：前、左、高（厘米）
    s = -(q[1] + q[2] + q[3]) * D; a1 = (A[0] - q[1]) * D; a2 = (A[1] - q[1] - q[2]) * D; v = GB * math.sin(q[4] * D); b = GB * math.cos(q[4] * D)
    r = R0 + L[0] * math.cos(a1) + L[1] * math.cos(a2) + GA * math.cos(s) - b * math.sin(s); z = Z0 + L[0] * math.sin(a1) + L[1] * math.sin(a2) + GA * math.sin(s) + b * math.cos(s)
    return (PX + r * math.cos(q[0] * D) + v * math.sin(q[0] * D), -r * math.sin(q[0] * D) + v * math.cos(q[0] * D), z)


def frame(v, now, tab=TAB, cap=CAP, cal=CAL, fault=None):        # 六个小数进来，走一趟，六个电机各到哪一格
    d = [undo(a, t[0], t[1]) for a, t in zip(v, tab)]
    if fault == 'lost': d = list(v)                    # 表丢了：LeRobot 不报错，原样放行
    if fault == 'twice': d = [undo(a, t[0], t[1]) for a, t in zip(d, tab)]
    c = [clip(a, b, cap) if cap else a for a, b in zip(d, now)]
    k = [to_tick(a, m, i) for i, (a, m) in enumerate(zip(c, cal))]
    r = [max(lo, min(hi, a + o)) for a, o, (lo, hi) in zip(k, REST, CAL)]                    # 电机自己不肯越过两头
    if fault == 'power': r = [to_tick(a, m, i) for i, (a, m) in enumerate(zip(now, CAL))]    # 没插电源：读得出，转不动
    return d, c, k, r, [to_deg(a, m, i) for i, (a, m) in enumerate(zip(r, cal))]


OTHER = table(demos(7, z=14.0, r0=24.0, r1=31.0))       # 另一批示范：杯子搁在架子上，又高又远


def run(fault=None, T=60, more=40):                    # 一整段：伸过去、合夹爪。模型每圈吐的是对的，弄坏的是后面那几道手
    tab = OTHER if fault == 'table' else TAB; cal = list(CAL)
    if fault == 'mid': lo, hi, _ = short(10); cal[0] = (lo, hi)
    now = [to_deg(to_tick(v, m, i), m, i) for i, (v, m) in enumerate(zip(HOME, CAL))]; out = []
    for t in range(T + more):
        v = [make(a, b[0], b[1]) for a, b in zip(PATH[min(t, T - 1)], TAB)]
        f = frame(v, now, tab, CAP, cal, fault); now = f[4]; out.append((v,) + f)
    return out


def real(r): return [to_deg(a, m, i) for i, (a, m) in enumerate(zip(r, CAL))]     # 电机在第几格，手臂真的弯到几度


# ---------- 小实验 1：0.6 用错一张表 ----------
NEAR = 16.0472                                         # 杯子摆得近，伸过去的时候肘正好弯 50 度
def wrong(v=.6, a=(-30.0, 70.0), b=(0.0, 100.0)):
    x, y = undo_mm(v, *a), undo_mm(v, *b); p = [CUP] + reach(NEAR) + [90.0, 60.0]; p[2] = x; q = list(p); q[2] = y
    return x, y, math.dist(grip(p), grip(q)), p, q


# ---------- 小实验 2：程序死了，电机手里还攥着一个目标 ----------
def die(at=.1, goal=90.0, cap=CAP, T=.6, dt=.001):
    q, g, P, G, n = 0.0, 0.0, [], [], round(at / dt); nxt = 0
    for i in range(round(T / dt) + 1):
        if i * FPS >= nxt * 1000 and i <= n:           # 程序还活着，到点就发一个新目标
            g = goal if cap is None else clip(goal, q, cap); nxt += 1
        P.append(q); G.append(g); q += max(-FAST * dt, min(FAST * dt, g - q))
    return P, G                                       # 每一毫秒：真到了几度，电机手里攥着的目标是几度


# ---------- 小实验 3：剪刀连着响几下才算不对 ----------
def alarm(goal, n, cap=CAP, end=110.0, stuck=False):   # 连着剪了 n 下就停。返回：停没停、走了几步、转了几度。stuck：没插电源，一动不动
    q = 0.0; run_ = 0
    for k in range(1, 121):
        c = clip(goal, q, cap); run_ = run_ + 1 if abs(c - goal) > 1e-4 else 0; q = q if stuck else max(-end, min(end, c))
        if run_ >= n: return True, k, abs(q)
        if abs(q - goal) < 1e-9: return False, k, abs(q)
    return False, 120, abs(q)


def dump():
    o = []; r = rng(11); E = demos()
    for _ in range(200): o += chain(-3 + 6 * r(), -60 + 120 * r(), 1 + 14 * r(), -20 + 40 * r(), 5 + 40 * r(), CAL[int(5 * r())], int(-60 + 120 * r()))
    for _ in range(100): a, b = -90 * r(), 90 * r(); v = -1 + 2 * r(); o += [undo_mm(v, a, b)]
    for _ in range(200): i = int(6 * r()); v = -120 + 240 * r(); t = to_tick(v, CAL[i], i); o += [float(t), to_deg(t, CAL[i], i)]
    o += [v for t in TAB for v in t] + [v for t in OTHER for v in t] + [float(v) for v in hist(E)] + [v for q in PATH for v in q] + [v for q in PATH for v in grip(q)]
    for g in (-6, -45, 90, 7.5):
        for c in (1, 2, 5, 10): q, n = steps(g, 0.0, c); o += q + [float(n)]
    for d in range(0, 31, 5): o += [float(v) for v in short(d)]
    for f in (None, 'table', 'lost', 'twice', 'mid', 'power'):
        for x in run(f): o += [float(v) for a in x for v in a]
    for v in (-1, -.5, 0, .6, 1): x, y, e, p, q = wrong(v); o += [x, y, e] + p + q
    for a in (.05, .1, .15, .3):
        for c in (None, 1, 2, 5, 10): P, G = die(a, cap=c); o += P[::20] + G[::20]
    for g in (-45, -180, -20):
        for n in range(1, 31): o += [float(v) for v in alarm(g, n)] + [float(v) for v in alarm(g, n, stuck=True)]
    return o


if __name__ == '__main__':
    f1 = lambda a, n=1: [round(v, n) for v in a]
    print('一个数走一趟：', f1(chain(-.2), 3))
    print('标定表：', [('%d 到 %d，中点 %.1f，两头 ±%.1f 度' % (lo, hi, (lo + hi) / 2, (hi - lo) / 2 / TICK)) for lo, hi in CAL[:5]])
    print('五十段示范，%d 帧。每个关节：平均、一般差多少、最小、最大' % (50 * 60)); [print('  ', n, f1(t, 2)) for n, t in zip('底座 肩 肘 腕 转腕 夹爪'.split(), TAB)]
    m, s, lo, hi = TAB[0]; print('同一个 −0.2：平均和一般差 → %.1f 度；最小和最大 → %.1f 度' % (undo(-.2, m, s), undo_mm(-.2, lo, hi)))
    print('底座朝哪儿的时候多：', hist(demos()))
    for g, c in ((-6, 5), (-45, 5), (-45, 2), (-45, 1), (-45, 10)): q, n = steps(g, 0.0, c); print('  从 0 到 %d 度，一步最多 %d 度：%d 步，%.2f 秒，剪了 %d 下，一秒最多 %d 度' % (g, c, len(q) - 1, (len(q) - 1) / FPS, n, c * FPS))
    for d in (0, 5, 10, 20): lo, hi, mid = short(d); print('  右边少掰 %d 度：%d 到 %d，中点 %.1f，歪 %.1f 度' % (d, lo, hi, mid, (2025 - mid) / TICK))
    G = PATH[-1]; print('抓杯子那一帧：', f1(G), '夹爪中间在', f1(grip(G)))
    for d in (1, 5): print('  底座差 %d 度，夹爪偏 %.2f 厘米' % (d, math.dist(grip(G), grip([G[0] + d] + G[1:]))))
    one = [G[i] + (1 / TICK if i < 4 else 0) for i in range(6)]; print('  前四个关节各差一格，夹爪偏 %.2f 毫米；底座差 8 格，偏 %.1f 毫米' % (10 * math.dist(grip(G), grip(one)), 10 * math.dist(grip(G), grip([G[0] + 8 / TICK] + G[1:]))))
    print('  一步最大转几度：', f1([max(abs(b[i] - a[i]) for a, b in zip(PATH, PATH[1:])) for i in range(6)], 2))
    for f in (None, 'table', 'lost', 'twice', 'mid', 'power'):
        X = run(f); v, d, c, k, r, b = X[59]; e = X[-1]
        print('%-6s 第 60 帧 度 %s 发 %s 读 %s 夹爪偏 %.1f 厘米；再过 40 帧偏 %.1f 厘米；剪了 %d 步' % (f, f1(d), k, r, math.dist(grip(real(r)), grip(G)), math.dist(grip(real(e[4])), grip(G)), sum(any(abs(p - q) > 1e-4 for p, q in zip(x[1], x[2])) for x in X)), '真的弯到', f1(real(r)))
    print('0.6：对的表 %.0f 度，错的表 %.0f 度，夹爪偏 %.1f 厘米' % wrong()[:3], f1(wrong()[3]), f1(wrong()[4]))
    for a in (.05, .1, .15, .2):
        for c in (5, 2, None): P = die(a, cap=c)[0]; print('  程序在 %.2f 秒死，剪刀 %s：那时 %.1f 度，最后停在 %.1f 度' % (a, c, P[round(a * 1000)], P[-1]))
    P = die(.1, cap=None)[0]; print('  没有剪刀，%.3f 秒转过 30 度' % (next(i for i, v in enumerate(P) if v >= 30) / 1000))
    for n in (5, 8, 9, 10, 20): print('  连着剪 %d 下就停：好的 45 度大动作' % n, alarm(-45, n), '；还原了两遍的', alarm(-180, n), '；没插电源的', alarm(-20, n, stuck=True))
    X = wrong(); e = 50.0
    while fk(X[3][:2] + [e] + X[3][3:])[2] > .3: e += .01
    print('0.6 用错表：肘弯到 %.1f 度，指尖就碰到桌面了' % e, f1(grip(X[3][:2] + [e] + X[3][3:])))
