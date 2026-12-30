/// <summary>한 축을 중심으로 회전한 손잡이나 문짝의 직교 좌표계.</summary>
internal readonly record struct Axes(Vec U, Vec V, Vec W)
{
    public Vec Project(Vec v) => new(Vec.Dot(U, v), Vec.Dot(V, v), Vec.Dot(W, v));
    public Vec World(Vec v) => new(U.X * v.X + V.X * v.Y + W.X * v.Z,
        U.Y * v.X + V.Y * v.Y + W.Y * v.Z, U.Z * v.X + V.Z * v.Y + W.Z * v.Z);
}

internal sealed record InclinedBox(Box Bounds, Axes Axes, Box Local)
{
    // Sculta가 내보낸 면의 법선에서 경사를 구한다. 가느다란 부재 전체를 큰 축 정렬 상자로 막지 않는다.
    public static InclinedBox? Read(double[] points)
    {
        Vec At(int i) => new(points[i], points[i + 1], points[i + 2]);
        for (int i = 0; i < points.Length; i += 9)
        {
            var a = At(i);
            var n = Vec.Cross(At(i + 3) - a, At(i + 6) - a);
            double length = n.Length;
            if (length < 1e-10) continue;
            var u = new Vec(n.X / length, n.Y / length, n.Z / length);
            bool x = Math.Abs(u.X) < 1e-6, y = Math.Abs(u.Y) < 1e-6, z = Math.Abs(u.Z) < 1e-6;
            if (x && y || x && z || y && z) continue;
            Vec w = x ? new(1, 0, 0) : y ? new(0, 1, 0) : new(0, 0, 1);
            var axes = new Axes(u, Vec.Cross(w, u), w);
            var vertices = new Vec[points.Length / 3];
            for (int j = 0; j < vertices.Length; j++) vertices[j] = At(j * 3);
            var bounds = Box.Around(vertices);
            for (int j = 0; j < vertices.Length; j++) vertices[j] = axes.Project(vertices[j]);
            var local = Box.Around(vertices);
            foreach (var p in vertices)
                if (!End(p.X, local.X0, local.X1) || !End(p.Y, local.Y0, local.Y1) || !End(p.Z, local.Z0, local.Z1))
                    throw new ArgumentException("기울어진 부재는 직육면체여야 합니다.");
            return new(bounds, axes, local);
        }
        return null;

        static bool End(double value, double low, double high) => value - low < .0001 || high - value < .0001;
    }

    public Box Relative(Vec center, double dx, double dy, double dz)
    {
        var offset = Axes.Project(center);
        // 이동 중의 최대 변위를 부재의 세 축에 각각 투영한다.
        double Margin(Vec axis) => Math.Abs(axis.X) * dx + Math.Abs(axis.Y) * dy + Math.Abs(axis.Z) * dz;
        return Local.Shift(-offset.X, -offset.Y, -offset.Z).Grow(Margin(Axes.U), Margin(Axes.V), Margin(Axes.W));
    }
}
