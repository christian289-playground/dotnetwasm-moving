/// <summary>SimReady에 저장된 볼록 충돌체 묶음. 회전축은 전체 충돌체의 중심이다.</summary>
public sealed class Furniture
{
    // 한 바퀴의 짧은 구간마다 자세를 다시 쓰므로 돌린 형상을 보관한다.
    const int CacheLimit = 6000;

    readonly Hull[] hulls;
    readonly bool tiltsAroundX;
    readonly Dictionary<(int, int), Oriented> cache = [];

    public double CenterX { get; }
    public double CenterY { get; }
    public double CenterZ { get; }
    public double Radius { get; }

    public Furniture(double[] points, int[] counts, bool tiltsAroundX)
    {
        this.tiltsAroundX = tiltsAroundX;
        double[] min = [double.MaxValue, double.MaxValue, double.MaxValue], max = [double.MinValue, double.MinValue, double.MinValue];
        for (int i = 0; i < points.Length; i++)
        {
            min[i % 3] = Math.Min(min[i % 3], points[i]);
            max[i % 3] = Math.Max(max[i % 3], points[i]);
        }
        (CenterX, CenterY, CenterZ) = ((min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2);

        hulls = new Hull[counts.Length];
        for (int h = 0, at = 0; h < counts.Length; h++)
        {
            var verts = new Vec[counts[h]];
            for (int i = 0; i < verts.Length; i++, at += 3)
            {
                verts[i] = new(points[at] - CenterX, points[at + 1] - CenterY, points[at + 2] - CenterZ);
                Radius = Math.Max(Radius, verts[i].Length);
            }
            hulls[h] = new Hull(verts);
        }
    }

    // 포장 상자와 손 공간은 원래 가구의 좌표계를 유지한다. 자세 캐시는 운반 조건별로 분리한다.
    Furniture(Furniture source, bool packed, List<Box> zones)
    {
        tiltsAroundX = source.tiltsAroundX;
        (CenterX, CenterY, CenterZ) = (source.CenterX, source.CenterY, source.CenterZ);
        int count = packed ? 0 : source.hulls.Length;
        hulls = new Hull[count + zones.Count];
        if (!packed)
        {
            source.hulls.CopyTo(hulls, 0);
            Radius = source.Radius;
        }
        foreach (var b in zones)
        {
            Vec[] corners = [
                new(b.X0, b.Y0, b.Z0), new(b.X0, b.Y0, b.Z1), new(b.X0, b.Y1, b.Z0), new(b.X0, b.Y1, b.Z1),
                new(b.X1, b.Y0, b.Z0), new(b.X1, b.Y0, b.Z1), new(b.X1, b.Y1, b.Z0), new(b.X1, b.Y1, b.Z1)
            ];
            hulls[count++] = new Hull(corners);
            foreach (var corner in corners) Radius = Math.Max(Radius, corner.Length);
        }
    }

    /// <summary>포장재는 여섯 면에, 작업자는 선택한 면마다 두 손에 필요한 공간을 확보한다.</summary>
    internal Furniture Prepare(double padding, int grip, double space, double height, List<Box> zones)
    {
        if (padding == 0 && grip == 0) return this;
        var bounds = Orient(0, 0).Bounds.Grow(padding, padding, padding);
        if (padding > 0) zones.Add(bounds);
        double y = bounds.Y0 + height * (bounds.Y1 - bounds.Y0);
        // 한 손은 폭 12 cm, 높이 14 cm. 각 면의 1/4, 3/4 지점에서 가구와 함께 회전한다.
        // 같은 작업자의 양손을 나란히 보관한다. 가로 양 끝부터, 이어서 앞뒤 두 면 순이다.
        for (int axis = 1; axis <= 2; axis++)
        {
            if ((grip & axis) == 0) continue;
            for (int side = -1; side <= 1; side += 2)
                for (int hand = -1; hand <= 1; hand += 2)
                {
                    if (axis == 1)
                    {
                        double x = side < 0 ? bounds.X0 - space : bounds.X1, z = hand * bounds.Z1 / 2;
                        zones.Add(new(x, x + space, y - .07, y + .07, z - .06, z + .06));
                    }
                    else
                    {
                        double z = side < 0 ? bounds.Z0 - space : bounds.Z1, x = hand * bounds.X1 / 2;
                        zones.Add(new(x - .06, x + .06, y - .07, y + .07, z, z + space));
                    }
                }
        }
        return new Furniture(this, padding > 0, zones);
    }

    public Oriented Orient(double yaw, double tilt)
    {
        var key = ((int)Math.Round(yaw * 1e6), (int)Math.Round(tilt * 1e6));
        if (cache.TryGetValue(key, out var found)) return found;
        if (cache.Count >= CacheLimit) cache.Clear();
        return cache[key] = new Oriented(hulls, yaw, tilt, tiltsAroundX);
    }

    /// <summary>화면 모형의 정점이 충돌체 밖으로 나온 최대 거리.</summary>
    public double Overhang(double[] points)
    {
        double worst = 0;
        for (int i = 0; i < points.Length; i += 3)
        {
            var p = new Vec(points[i] - CenterX, points[i + 1] - CenterY, points[i + 2] - CenterZ);
            double nearest = double.MaxValue;
            foreach (var hull in hulls)
            {
                nearest = Math.Min(nearest, hull.Outside(p));
                if (nearest <= worst) break;
            }
            worst = Math.Max(worst, nearest);
        }
        return worst;
    }
}

public readonly record struct Vec(double X, double Y, double Z)
{
    public double Length => Math.Sqrt(X * X + Y * Y + Z * Z);
    public static Vec operator -(Vec a, Vec b) => new(a.X - b.X, a.Y - b.Y, a.Z - b.Z);
    public static Vec operator +(Vec a, Vec b) => new(a.X + b.X, a.Y + b.Y, a.Z + b.Z);
    public static Vec operator *(Vec v, double scale) => new(v.X * scale, v.Y * scale, v.Z * scale);
    public static double Dot(Vec a, Vec b) => a.X * b.X + a.Y * b.Y + a.Z * b.Z;
    public static Vec Cross(Vec a, Vec b) => new(a.Y * b.Z - a.Z * b.Y, a.Z * b.X - a.X * b.Z, a.X * b.Y - a.Y * b.X);
}

public readonly record struct Box(double X0, double X1, double Y0, double Y1, double Z0, double Z1)
{
    public Box Grow(double x, double y, double z) => new(X0 - x, X1 + x, Y0 - y, Y1 + y, Z0 - z, Z1 + z);
    public Box Shift(double x, double y, double z) => new(X0 + x, X1 + x, Y0 + y, Y1 + y, Z0 + z, Z1 + z);
    public bool Overlaps(in Box b) => X0 < b.X1 && b.X0 < X1 && Y0 < b.Y1 && b.Y0 < Y1 && Z0 < b.Z1 && b.Z0 < Z1;

    public static Box Around(IReadOnlyList<Vec> points)
    {
        double x0 = double.MaxValue, x1 = double.MinValue, y0 = x0, y1 = x1, z0 = x0, z1 = x1;
        foreach (var p in points)
        {
            x0 = Math.Min(x0, p.X); x1 = Math.Max(x1, p.X);
            y0 = Math.Min(y0, p.Y); y1 = Math.Max(y1, p.Y);
            z0 = Math.Min(z0, p.Z); z1 = Math.Max(z1, p.Z);
        }
        return new(x0, x1, y0, y1, z0, z1);
    }
}

public sealed class Hull
{
    const double Flat = 1e-4;
    readonly List<(Vec Normal, double Offset)> planes = [];

    public Vec[] Verts { get; }
    /// <summary>면별 정점 번호. 둘레 순서로 정렬되어 있다.</summary>
    public List<int[]> Faces { get; } = [];

    public Hull(Vec[] verts)
    {
        Verts = verts;
        for (int i = 0; i < verts.Length; i++)
            for (int j = i + 1; j < verts.Length; j++)
                for (int k = j + 1; k < verts.Length; k++)
                    AddFace(i, j, k);
        if (Faces.Count < 4) throw new ArgumentException("충돌체의 볼록 껍질을 만들 수 없습니다.");
    }

    void AddFace(int i, int j, int k)
    {
        var n = Vec.Cross(Verts[j] - Verts[i], Verts[k] - Verts[i]);
        if (n.Length < 1e-9) return;
        n = new(n.X / n.Length, n.Y / n.Length, n.Z / n.Length);
        double d = Vec.Dot(n, Verts[i]);
        bool above = false, below = false;
        foreach (var v in Verts)
        {
            double s = Vec.Dot(n, v) - d;
            above |= s > Flat;
            below |= s < -Flat;
            if (above && below) return;
        }
        if (above) (n, d) = (new(-n.X, -n.Y, -n.Z), -d);
        foreach (var p in planes)
            if (Vec.Dot(p.Normal, n) > 1 - 1e-7 && Math.Abs(p.Offset - d) < Flat) return;
        planes.Add((n, d));

        var u = Verts[j] - Verts[i];
        var w = Vec.Cross(n, u);
        var on = Enumerable.Range(0, Verts.Length).Where(v => Vec.Dot(n, Verts[v]) - d > -Flat).ToArray();
        double cu = on.Average(v => Vec.Dot(u, Verts[v])), cw = on.Average(v => Vec.Dot(w, Verts[v]));
        Faces.Add([.. on.OrderBy(v => Math.Atan2(Vec.Dot(w, Verts[v]) - cw, Vec.Dot(u, Verts[v]) - cu))]);
    }

    public double Outside(Vec p)
    {
        double far = double.MinValue;
        foreach (var (n, d) in planes) far = Math.Max(far, Vec.Dot(n, p) - d);
        return far;
    }
}

/// <summary>한 자세로 돌린 가구. 세 투영면의 볼록 다각형은 처음 필요할 때 계산한다.</summary>
public sealed class Oriented
{
    public OrientedHull[] Hulls { get; }
    public readonly Box Bounds;
    public double FlatRadius { get; }
    internal Axes Rotation { get; }
    internal Vec Right { get; }
    internal Vec Forward { get; }
    Dictionary<Axes, OrientedHull[]>? projections;

    internal OrientedHull[] Project(Axes axes)
    {
        projections ??= [];
        if (!projections.TryGetValue(axes, out var result))
            projections[axes] = result = Array.ConvertAll(Hulls, hull => hull.Project(axes));
        return result;
    }

    public Oriented(Hull[] hulls, double yaw, double tilt, bool aroundX)
    {
        double ct = Math.Cos(tilt), st = Math.Sin(tilt), cy = Math.Cos(yaw), sy = Math.Sin(yaw);
        Right = new(cy, 0, -sy);
        Forward = new(sy, 0, cy);
        Rotation = aroundX
            ? new Axes(Right, new(sy * st, ct, cy * st), new(sy * ct, -st, cy * ct))
            : new Axes(new(cy * ct, st, -sy * ct), new(-cy * st, ct, sy * st), Forward);
        Hulls = new OrientedHull[hulls.Length];
        var bounds = new Vec[hulls.Length * 2];
        for (int h = 0; h < hulls.Length; h++)
        {
            var verts = new Vec[hulls[h].Verts.Length];
            for (int i = 0; i < verts.Length; i++)
            {
                var v = verts[i] = Rotation.World(hulls[h].Verts[i]);
                FlatRadius = Math.Max(FlatRadius, Math.Sqrt(v.X * v.X + v.Z * v.Z));
            }
            var oriented = Hulls[h] = new(verts, hulls[h].Faces);
            var b = oriented.Bounds;
            bounds[h * 2] = new(b.X0, b.Y0, b.Z0);
            bounds[h * 2 + 1] = new(b.X1, b.Y1, b.Z1);
        }
        Bounds = Box.Around(bounds);
    }
}

public sealed class OrientedHull(Vec[] verts, List<int[]> faces)
{
    double[]? xz, xy, zy;

    public Vec[] Verts => verts;
    public readonly Box Bounds = Box.Around(verts);

    internal OrientedHull Project(Axes axes) => new(Array.ConvertAll(verts, axes.Project), faces);

    /// <summary>box는 가구 중심 기준 좌표다. 맞닿기만 한 경우는 겹침이 아니다.</summary>
    public bool Hits(in Box box)
    {
        ref readonly var b = ref Bounds;
        if (!box.Overlaps(b)) return false;
        // 한 축을 완전히 덮으면 나머지 두 축의 투영 겹침이 정확한 답이다.
        if (box.Y0 <= b.Y0 && box.Y1 >= b.Y1) return OverXZ(box);
        if (box.Z0 <= b.Z0 && box.Z1 >= b.Z1) return OverXY(box);
        if (box.X0 <= b.X0 && box.X1 >= b.X1) return OverZY(box);
        return OverXZ(box) && OverXY(box) && OverZY(box) && (Clip(box).Count > 0 || Contains(box));
    }

    bool OverXZ(in Box b) => Overlap(xz ??= Edges(v => (v.X, v.Z)), b.X0, b.X1, b.Z0, b.Z1);
    bool OverXY(in Box b) => Overlap(xy ??= Edges(v => (v.X, v.Y)), b.X0, b.X1, b.Y0, b.Y1);
    bool OverZY(in Box b) => Overlap(zy ??= Edges(v => (v.Z, v.Y)), b.Z0, b.Z1, b.Y0, b.Y1);

    static bool Overlap(double[] edges, double u0, double u1, double v0, double v1)
    {
        for (int i = 0; i < edges.Length; i += 3)
        {
            double nu = edges[i], nv = edges[i + 1];
            if ((nu > 0 ? u0 : u1) * nu + (nv > 0 ? v0 : v1) * nv >= edges[i + 2]) return false;
        }
        return true;
    }

    double[] Edges(Func<Vec, (double U, double V)> project)
    {
        var points = verts.Select(project).OrderBy(p => p.U).ThenBy(p => p.V).ToArray();
        var ring = new List<(double U, double V)>();
        for (int pass = 0; pass < 2; pass++)
        {
            int start = ring.Count;
            foreach (var p in points)
            {
                while (ring.Count - start >= 2)
                {
                    var (a, b) = (ring[^2], ring[^1]);
                    if ((b.U - a.U) * (p.V - a.V) - (b.V - a.V) * (p.U - a.U) > 0) break;
                    ring.RemoveAt(ring.Count - 1);
                }
                ring.Add(p);
            }
            ring.RemoveAt(ring.Count - 1);
            Array.Reverse(points);
        }
        var edges = new double[ring.Count * 3];
        for (int i = 0; i < ring.Count; i++)
        {
            var (a, b) = (ring[i], ring[(i + 1) % ring.Count]);
            double nu = b.V - a.V, nv = a.U - b.U;
            (edges[i * 3], edges[i * 3 + 1], edges[i * 3 + 2]) = (nu, nv, nu * a.U + nv * a.V);
        }
        return edges;
    }

    bool Contains(in Box box)
    {
        var center = new Vec((box.X0 + box.X1) / 2, (box.Y0 + box.Y1) / 2, (box.Z0 + box.Z1) / 2);
        var middle = new Vec(verts.Average(v => v.X), verts.Average(v => v.Y), verts.Average(v => v.Z));
        foreach (var face in faces)
        {
            var origin = verts[face[0]];
            var n = Vec.Cross(verts[face[1]] - origin, verts[face[2]] - origin);
            if (Vec.Dot(n, center - origin) * Vec.Dot(n, middle - origin) < 0) return false;
        }
        return true;
    }

    /// <summary>충돌체 표면 중 box 안에 들어온 부분의 꼭짓점.</summary>
    public List<Vec> Clip(in Box box)
    {
        var inside = new List<Vec>();
        List<Vec> from = [], to = [];
        foreach (var face in faces)
        {
            from.Clear();
            foreach (int i in face) from.Add(verts[i]);
            for (int side = 0; side < 6 && from.Count > 0; side++, (from, to) = (to, from))
            {
                to.Clear();
                for (int i = 0; i < from.Count; i++)
                {
                    var (a, b) = (from[i], from[(i + 1) % from.Count]);
                    double da = Depth(a, box, side), db = Depth(b, box, side);
                    if (da >= 0) to.Add(a);
                    if (da * db < 0)
                    {
                        double t = da / (da - db);
                        to.Add(new(a.X + (b.X - a.X) * t, a.Y + (b.Y - a.Y) * t, a.Z + (b.Z - a.Z) * t));
                    }
                }
            }
            inside.AddRange(from);
        }
        return inside;
    }

    static double Depth(Vec p, in Box b, int side) => side switch
    {
        0 => p.X - b.X0, 1 => b.X1 - p.X, 2 => p.Y - b.Y0, 3 => b.Y1 - p.Y, 4 => p.Z - b.Z0, _ => b.Z1 - p.Z
    };
}
