/// <summary>원래 가구 좌표계의 손 위치와 정적 하중. 포장재의 질량은 가운데에 분포한다고 본다.</summary>
internal sealed class CarryLoad
{
    public const double Gravity = 9.80665;
    public readonly double Height, Breadth, Reach, Mass, Limit;
    public readonly Box Envelope;
    public readonly Vec Center;
    public readonly Vec[] Palms;
    public readonly bool[] AcrossX;
    readonly Vec[] supports;

    public CarryLoad(Box bare, double padding, int grip, List<Box> zones, double[] settings)
    {
        (Height, Breadth, Reach) = (settings[0], settings[1], settings[2]);
        Mass = settings[3] + settings[4];
        Limit = settings[5];
        Center = new Vec((bare.X1 - bare.X0) * settings[6], (bare.Y1 - bare.Y0) * settings[7],
            (bare.Z1 - bare.Z0) * settings[8]) * (settings[3] / Mass);
        Envelope = bare.Grow(padding, padding, padding);
        AcrossX = grip switch { 1 => [true, true], 2 => [false, false], _ => [true, true, false, false] };
        Palms = new Vec[AcrossX.Length * 2];
        supports = new Vec[Palms.Length];
        int first = padding > 0 ? 1 : 0;
        for (int i = 0; i < Palms.Length; i++)
        {
            var b = zones[first + i];
            var palm = Palms[i] = new((b.X0 + b.X1) / 2, (b.Y0 + b.Y1) / 2, (b.Z0 + b.Z1) / 2);
            // 힘이 작용하는 곳은 손의 중심이 아니라 포장 표면이다.
            int sign = i / 2 % 2 == 0 ? -1 : 1;
            supports[i] = AcrossX[i / 2] ? palm with { X = sign * Envelope.X1 } : palm with { Z = sign * Envelope.Z1 };
        }
    }

    /// <summary>
    /// 수직 반력의 합과 두 수평 축의 모멘트가 평형이어야 한다. 손 지지점들의 중심은 대칭이므로
    /// 중심에서 질량중심 방향의 가장 먼 지지 변까지 하중을 선형으로 옮기고 나머지는 균등 분배한다.
    /// 지지 다각형 밖이면 음의 반력 없이는 지탱할 수 없다. 결과 단위는 kgf.
    /// </summary>
    public bool Reactions(Axes rotation, Span<double> forces)
    {
        var middle = new Vec(0, supports[0].Y, 0);
        var offset = rotation.World(Center - middle);
        Span<Vec> points = stackalloc Vec[supports.Length];
        for (int i = 0; i < points.Length; i++) points[i] = rotation.World(supports[i] - middle);
        double best = double.PositiveInfinity, a = 0, b = 0;
        int first = 0, second = 0;
        for (int i = 0; i < points.Length; i++)
        {
            var p = points[i];
            // 90°로 세웠을 때 투영된 손들이 한 직선 위에 놓일 수 있다.
            double norm = p.X * p.X + p.Z * p.Z;
            if (norm > 1e-12 && Math.Abs(Cross(p, offset)) < 1e-9)
            {
                double t = (p.X * offset.X + p.Z * offset.Z) / norm;
                if (t >= 0 && t < best) (first, second, a, b, best) = (i, i, t, 0, t);
            }
            for (int j = 0; j < i; j++)
            {
                var q = points[j];
                double area = Cross(p, q);
                if (Math.Abs(area) < 1e-10) continue;
                double u = Cross(offset, q) / area, v = Cross(p, offset) / area;
                if (u < -1e-9 || v < -1e-9 || u + v >= best) continue;
                (first, second, a, b, best) = (i, j, u, v, u + v);
            }
        }
        if (best > 1 + 1e-8) { forces.Clear(); return false; }
        forces.Fill(Mass * Math.Max(0, 1 - best) / points.Length);
        forces[first] += Mass * Math.Max(0, a);
        forces[second] += Mass * Math.Max(0, b);
        return true;

        static double Cross(Vec p, Vec q) => p.X * q.Z - q.X * p.Z;
    }
}
