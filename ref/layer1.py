"""第1层：六个数。六个角度，怎么就变成了夹爪在哪儿；倒过来又怎么算。
平面公式和 ref/arm.py 里按官方 URDF 一节一节乘矩阵的结果对过，差不到 0.02 毫米。"""
import math
from common import rng

D = math.pi / 180
PX, R0, Z0 = 3.8835, 3.0399, 11.66                     # 底座转轴在前面多远；肩膀离转轴多远、多高
L = (11.6, 13.5, 15.9423)                              # 大臂、小臂、手（到指尖）多长
A = (76.0323, 2.2075, -2.8405)                         # 六个数都是 0 的时候，三节各朝哪（度）
LIM = [(-110, 110), (-100, 100), (-96.8, 96.8), (-95, 95), (-157.2, 162.8), (0, 100)]


def links(q):                                          # 三节各在桌面上投多长影子、升高多少
    s = (q[1], q[1] + q[2], q[1] + q[2] + q[3])
    return [(L[i] * math.cos((A[i] - s[i]) * D), L[i] * math.sin((A[i] - s[i]) * D)) for i in range(3)]


def fk(q):                                             # 六个数 → 指尖在前多少、左多少、高多少
    k = links(q); r = R0 + sum(a for a, _ in k); z = Z0 + sum(b for _, b in k)
    return (PX + r * math.cos(q[0] * D), -r * math.sin(q[0] * D), z)


def ik(x, y, z, pitch=-90.0, low=False, roll=0.0, g=60.0):   # 倒着算；够不着就尽量伸过去
    dx = x - PX; R = math.hypot(dx, y); q1 = math.atan2(-y, dx) / D; t3 = (A[2] + pitch) * D
    wr = R - L[2] * math.cos(t3) - R0; wz = z - L[2] * math.sin(t3) - Z0; l1, l2 = L[:2]
    d = math.hypot(wr, wz); far = l1 + l2 - 1e-6; ok = abs(l1 - l2) <= d <= far
    k = 1 if ok else (far if d > far else abs(l1 - l2) + 1e-6) / d; wr *= k; wz *= k; d *= k
    b = math.acos(max(-1, min(1, (d * d - l1 * l1 - l2 * l2) / (2 * l1 * l2)))) * (1 if low else -1)
    t1 = math.atan2(wz, wr) - math.atan2(l2 * math.sin(b), l1 + l2 * math.cos(b)); t2 = t1 + b
    q2 = A[0] - t1 / D; q3 = A[1] - t2 / D - q2; q = [q1, q2, q3, -pitch - q2 - q3, roll, g]
    return q, ok and all(lo - 1e-9 <= v <= hi + 1e-9 for v, (lo, hi) in zip(q, LIM))


dist = math.dist
def lerp(a, b, u): return [x + (y - x) * u for x, y in zip(a, b)]


POSE = [20.0, -10.0, 30.0, 45.0, 0.0, 60.0]             # 开场的样子
FROM, TO = (24.0, -14.0, 6.0), (24.0, 16.0, 6.0)       # 从右边挪到左边


def bulge(n=60):                                       # 六个数一起匀速走，离直线最远偏多少
    a, b = ik(*FROM, -75)[0], ik(*TO, -75)[0]; P = [fk(lerp(a, b, i / n)) for i in range(n + 1)]
    u = [(TO[i] - FROM[i]) / dist(FROM, TO) for i in range(3)]; worst = 0
    for p in P:
        w = [p[i] - FROM[i] for i in range(3)]; t = sum(w[i] * u[i] for i in range(3))
        worst = max(worst, dist(w, [t * v for v in u]))
    return worst, P


def one_deg(q, i, d=1.0):                              # 第 i 个数差 d 度，指尖偏多少
    p = list(q); p[i] += d; return dist(fk(q), fk(p))


def stiff(R, step=1.0, z=8.0, pitch=-20.0):            # 离得越远，再伸 1 厘米，肩和肘各要转多少度
    a, ok1 = ik(PX + R, 0, z, pitch); b, ok2 = ik(PX + R + step, 0, z, pitch)
    return max(abs(b[i] - a[i]) for i in (1, 2)), ok1 and ok2


def ring(n=72, c=(25.0, 0.0), r=6.0, z=8.0):           # 夹爪画一个圆，六个数各走各的
    return [ik(c[0] + r * math.cos(2 * math.pi * i / n), c[1] + r * math.sin(2 * math.pi * i / n), z, -70)[0] for i in range(n + 1)]


def dump():
    o = []; r = rng(11)
    for _ in range(300):
        q = [LIM[k][0] + r() * (LIM[k][1] - LIM[k][0]) for k in range(6)]; o += list(fk(q)) + [v for p in links(q) for v in p]
    for _ in range(300):
        x, y, z, p = 12 + r() * 28, -22 + 44 * r(), 1 + r() * 20, -90 + r() * 70; q, ok = ik(x, y, z, p, r() < .4); o += q + [float(ok)]
    w, P = bulge(); o.append(w); o += [v for p in P for v in p]
    G = ik(24, -6, 4.6, -75)[0]
    for i in range(5): o += [one_deg(G, i), one_deg(G, i, 5.0), one_deg(POSE, i)]
    for k in range(20, 41): o += [float(stiff(float(k))[0]), float(stiff(float(k))[1])]
    o += [v for q in ring() for v in q]
    return o


if __name__ == '__main__':
    import numpy as np, arm
    r = rng(5); e = 0
    for _ in range(2000):
        q = [LIM[k][0] + r() * (LIM[k][1] - LIM[k][0]) for k in range(4)] + [0, 0]; e = max(e, dist(fk(q), arm.tip(q[:5])))
    print('平面公式和官方 URDF 比，2000 个姿势，最多差 %.4f 厘米' % e)
    print('全是 0：', [round(v, 1) for v in fk([0] * 6)], ' 开场：', [round(v, 1) for v in fk(POSE)], '影子', [tuple(round(v, 1) for v in p) for p in links(POSE)])
    q, ok = ik(24, -6, 4.6, -75); print('倒着算 (24, −6, 4.6)：', [round(v, 1) for v in q], ok, '代回去', [round(v, 6) for v in fk(q)]); print('  另一种解：', [round(v, 1) for v in ik(24, -6, 4.6, -75, True)[0]], ik(24, -6, 4.6, -75, True)[1])
    for p in (-90, -75, -60, -45, -30):
        a = [k for k in range(100, 460) if ik(PX + k / 10, 0, 4.6, p)[1]]; b = [k for k in range(100, 460) if ik(PX + k / 10, 0, 4.6, p, True)[1]]; print('  朝下 %d 度，离转轴 %.1f 到 %.1f；肘朝下的解 %s' % (-p, a[0] / 10, a[-1] / 10, '%.1f 到 %.1f' % (b[0] / 10, b[-1] / 10) if b else '没有'))
    print('六个数匀速走，从 %s 到 %s，路 %.0f 厘米，最多偏离直线 %.2f 厘米' % (FROM, TO, dist(FROM, TO), bulge()[0]))
    G = ik(24, -6, 4.6, -75)[0]; print('抓杯子的姿势，各差 1 度偏几厘米：', ['%.2f' % one_deg(G, i) for i in range(5)], '差 5 度：', ['%.2f' % one_deg(G, i, 5) for i in range(5)])
    q = list(G); q[0], q[1] = q[0], q[1]; q2 = [v + 5 for v in G[:4]] + G[4:]; print('前四个都差 5 度：%.1f 厘米' % dist(fk(G), fk(q2)))
    a = list(POSE); b = [25.0] + a[1:]; c = [45.0] + a[1:]; print('20 度去 25 度，挪 %.1f 厘米；当成再转 25 度，挪 %.1f 厘米' % (dist(fk(a), fk(b)), dist(fk(a), fk(c))))
    for R in (25, 30, 35, 38, 40, 41.7): print('离转轴 %d 厘米，再伸 1 厘米，肩和肘最多转 %.1f 度' % (R, stiff(R)[0]), stiff(R)[1])
    Q = np.array(ring()); print('画圆时各关节走多大范围：', [round(float(v), 1) for v in Q.max(0) - Q.min(0)])
