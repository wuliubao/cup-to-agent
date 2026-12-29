"""SO-101 的运动学：六个角度 → 夹爪在哪儿。尺寸来自官方 URDF（TheRobotStudio/SO-ARM100，Apache-2.0）
armviz/armviz.js 里的 AV.fk、AV.ik 逐行照着写。长度用厘米，角度用度；x 向前，y 向左，z 向上。"""
import numpy as np

# 每个关节：离上一节多远（米）、怎么转过来（rpy，弧度）
JOINTS = [
    ('shoulder_pan', (0.0388353, -8.97657e-09, 0.0624), (3.14159, 4.18253e-17, -3.14159), (-110.0, 110.0)),
    ('shoulder_lift', (-0.0303992, -0.0182778, -0.0542), (-1.5708, -1.5708, 0), (-100.0, 100.0)),
    ('elbow_flex', (-0.11257, -0.028, 1.73763e-16), (-3.63608e-16, 8.74301e-16, 1.5708), (-96.8, 96.8)),
    ('wrist_flex', (-0.1349, 0.0052, 3.62355e-17), (4.02456e-15, 8.67362e-16, -1.5708), (-95.0, 95.0)),
    ('wrist_roll', (5.55112e-17, -0.0611, 0.0181), (1.5708, 0.0486795, 3.14159), (-157.2, 162.8)),
]
TIP = (-0.0079, -0.000218121, -0.0981274)          # 夹爪中心，离手腕旋转那一节
JAW = ((0.0202, 0.0188, -0.0234), (1.5708, -5.24284e-08, -1.41553e-15))   # 会动的那片夹爪


def rot(r, p, y):
    cr, sr, cp, sp, cy, sy = np.cos(r), np.sin(r), np.cos(p), np.sin(p), np.cos(y), np.sin(y)
    return np.array([[cy * cp, cy * sp * sr - sy * cr, cy * sp * cr + sy * sr],
                     [sy * cp, sy * sp * sr + cy * cr, sy * sp * cr - cy * sr],
                     [-sp, cp * sr, cp * cr]])


def rz(a):
    c, s = np.cos(a), np.sin(a)
    return np.array([[c, -s, 0], [s, c, 0], [0, 0, 1.0]])


def fk(q):
    """q：前五个角度（度）。返回每个关节的位置（厘米）、朝向，最后一个是夹爪中心"""
    p, R, P, F = np.zeros(3), np.eye(3), [], []
    for (name, xyz, rpy, lim), a in zip(JOINTS, q):
        p = p + R @ np.array(xyz) * 100
        R = R @ rot(*rpy) @ rz(np.radians(a))
        P.append(p); F.append(R)
    return P + [p + R @ np.array(TIP) * 100], F


def tip(q):
    return fk(q)[0][-1]


def pitch(q):
    """夹爪朝哪：0 是平着往前，−90 是朝正下方"""
    P, F = fk(q)
    d = F[-1] @ np.array([0, 0, -1.0])
    return np.degrees(np.arctan2(d[2], np.hypot(d[0], d[1])))


if __name__ == '__main__':
    np.set_printoptions(precision=2, suppress=True)
    for q in [(0,) * 5, (30, 0, 0, 0, 0), (0, 30, 0, 0, 0), (0, 0, 30, 0, 0), (0, 0, 0, 30, 0), (0, 0, 0, 0, 30), (0, -100, 90, 60, 0)]:
        P, F = fk(q)
        print(q, 'pitch %.1f' % pitch(q)); print(np.array(P))
