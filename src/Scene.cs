/// <summary>가구 중심의 수평 위치, 좌우 회전, 기울기, 바닥에서 든 높이. 각도는 라디안이다.</summary>
public readonly record struct Pose(double X, double Z, double Yaw, double Tilt, double Lift)
{
    public static Pose Lerp(in Pose a, in Pose b, double t) => new(a.X + (b.X - a.X) * t, a.Z + (b.Z - a.Z) * t,
        a.Yaw + (b.Yaw - a.Yaw) * t, a.Tilt + (b.Tilt - a.Tilt) * t, a.Lift + (b.Lift - a.Lift) * t);
}

/// <summary>출입 조건 안에 놓인 가구. 정지 자세와 두 자세 사이의 연속 움직임을 판정한다.</summary>
public sealed class Scene(Passage passage, Furniture furniture)
{
    /// <summary>움직임을 나눠도 이보다 좁은 틈은 통과로 보지 않는다.</summary>
    public const double Tolerance = .0025;

    readonly Box[] solids = [.. passage.Solids];
    readonly InclinedBox[] inclined = [.. passage.Inclined];

    public Passage Passage => passage;
    public Furniture Furniture => furniture;
    public long Checks { get; private set; }
    internal Crew? Team { get; init; }
    internal CarryFault StopReason { get; private set; }

    internal CarryFault WorkersAt(in Pose p)
    {
        if (Team is null) return CarryFault.None;
        var body = Orient(p);
        return Team.Evaluate(p, body, Height(p, body));
    }

    internal bool FitsCabin(in Pose p) => p.X + Orient(p).Bounds.X0 >= .1 &&
        (Team is null || WorkersAt(p) == CarryFault.None && Team.InsideCabin());

    public Oriented Orient(in Pose p) => furniture.Orient(p.Yaw, p.Tilt);

    /// <summary>바닥이나 계단코 위에 놓았을 때의 가구 중심 높이에 든 높이를 더한다.</summary>
    public double Height(in Pose p) => Height(p, Orient(p));

    double Height(in Pose p, Oriented body)
    {
        if (passage.Slope == 0) return p.Lift - body.Bounds.Y0;
        double y = double.MinValue;
        foreach (var hull in body.Hulls)
            foreach (var v in hull.Verts) y = Math.Max(y, passage.Ground(p.X + v.X, p.Z + v.Z) - v.Y);
        return y + p.Lift;
    }

    public bool Hits(in Pose p) => Hits(p, Orient(p), 0, 0, 0) || WorkersAt(p) != CarryFault.None;

    bool Hits(in Pose p, Oriented body, double gx, double gy, double gz)
    {
        Checks++;
        double x = p.X, y = Height(p, body), z = p.Z;
        ref readonly var b = ref body.Bounds;
        double x0 = x + b.X0 - gx, x1 = x + b.X1 + gx, y0 = y + b.Y0 - gy, y1 = y + b.Y1 + gy, z0 = z + b.Z0 - gz, z1 = z + b.Z1 + gz;
        for (int i = 0; i < solids.Length; i++)
        {
            ref readonly var s = ref solids[i];
            if (s.X0 >= x1 || s.X1 <= x0 || s.Z0 >= z1 || s.Z1 <= z0 || s.Y0 >= y1 || s.Y1 <= y0) continue;
            var box = new Box(s.X0 - gx - x, s.X1 + gx - x, s.Y0 - gy - y, s.Y1 + gy - y, s.Z0 - gz - z, s.Z1 + gz - z);
            foreach (var hull in body.Hulls)
                if (hull.Hits(box)) return true;
        }
        foreach (var obstacle in inclined)
        {
            if (!obstacle.Bounds.Overlaps(new Box(x0, x1, y0, y1, z0, z1))) continue;
            var box = obstacle.Relative(new Vec(x, y, z), gx, gy, gz);
            foreach (var hull in body.Project(obstacle.Axes))
                if (hull.Hits(box)) return true;
        }
        return false;
    }

    /// <summary>이 자세에서 주어진 크기까지 움직여도 닿지 않으면 참이다. 받침 높이가 따라 변하는 몫도 넣는다.</summary>
    public bool Roomy(in Pose p, double dx, double dz, double yaw, double tilt, double lift) =>
        Team is null && CargoRoomy(p, dx, dz, yaw, tilt, lift);

    bool CargoRoomy(in Pose p, double dx, double dz, double yaw, double tilt, double lift)
    {
        var body = Orient(p);
        double lean = tilt * furniture.Radius;
        double turn = lean + yaw * (tilt == 0 ? body.FlatRadius : furniture.Radius);
        double gx = dx + turn, gz = dz + turn;
        var b = body.Bounds;
        double climb = passage.HeightChange(p.X + b.X0, p.Z + b.Z0, p.Z + b.Z1, gx, gz);
        return !Hits(p, body, gx, 2 * lean + climb + lift, gz);
    }

    /// <summary>
    /// 구간 전체가 비어 있을 때만 참이다. 가운데 자세에서 구간 안의 어떤 점도 넘지 못하는 거리만큼
    /// 장애물을 키워 검사하고, 닿으면 반으로 나눈다. 따라서 표본 사이로 벽을 건너뛸 수 없다.
    /// </summary>
    public bool Clear(in Pose a, in Pose b)
    {
        if (!passage.Inside(a.X, a.Z) || !passage.Inside(b.X, b.Z)) return false;
        if (!ClearSpan(a, b)) return false;
        if (Team is null) return true;
        // 짐과 달리 작업자는 자세가 변한다. 격자 사이와 경로를 다듬을 때도 보폭과 각도를 세분한다.
        double travel = Math.Abs(a.X - b.X) + Math.Abs(a.Z - b.Z) + Math.Abs(a.Lift - b.Lift);
        double angle = Math.Abs(a.Yaw - b.Yaw) + Math.Abs(a.Tilt - b.Tilt);
        int count = Math.Max(1, (int)Math.Ceiling(travel / .025 + angle / (Math.PI / 90)));
        for (int i = 0; i <= count; i++)
        {
            var failure = WorkersAt(Pose.Lerp(a, b, (double)i / count));
            if (failure == CarryFault.None) continue;
            StopReason = failure;
            return false;
        }
        return true;
    }

    bool ClearSpan(in Pose a, in Pose b)
    {
        var m = Pose.Lerp(a, b, .5);
        if (!passage.Inside(m.X, m.Z)) return false;
        double dx = Math.Abs(b.X - a.X) / 2, dz = Math.Abs(b.Z - a.Z) / 2;
        double yaw = Math.Abs(b.Yaw - a.Yaw) / 2, tilt = Math.Abs(b.Tilt - a.Tilt) / 2, lift = Math.Abs(b.Lift - a.Lift) / 2;
        if (CargoRoomy(m, dx, dz, yaw, tilt, lift)) return true;
        bool exact = inclined.Length == 0 && yaw + tilt + lift + passage.Slope == 0 && (dx == 0 || dz == 0);
        if (exact || dx + dz + lift + (yaw + tilt) * furniture.Radius <= Tolerance || Hits(m, Orient(m), 0, 0, 0)) return false;
        return ClearSpan(a, m) && ClearSpan(m, b);
    }

    /// <summary>처음 막히기 직전까지 움직인 자세.</summary>
    public Pose Advance(in Pose from, in Pose to)
    {
        StopReason = CarryFault.None;
        if (Clear(from, to)) return to;
        var safe = from;
        for (double low = 0, step = .5; step > 1.0 / 2048; step /= 2)
        {
            var next = Pose.Lerp(from, to, low + step);
            if (!Clear(safe, next)) continue;
            (safe, low) = (next, low + step);
        }
        return safe;
    }

    /// <summary>축 방향으로 잰, 가장 가까운 장애물까지의 여유.</summary>
    public double Clearance(in Pose p)
    {
        if (Hits(p)) return 0;
        double low = 0, high = 1;
        var body = Orient(p);
        if (!Hits(p, body, high, high, high) && Team?.Near(high) != true) return high;
        while (high - low > .0005)
        {
            double mid = (low + high) / 2;
            if (Hits(p, body, mid, mid, mid) || Team?.Near(mid) == true) high = mid; else low = mid;
        }
        return low;
    }

    /// <summary>장애물 표면에서 reach 안에 들어온 가구 표면의 범위.</summary>
    public List<Box> Contacts(in Pose p, double reach)
    {
        var body = Orient(p);
        double y = Height(p);
        var found = new List<Box>();
        if (Team is not null)
        {
            WorkersAt(p);
            Team.Near(reach, found);
        }
        foreach (var solid in solids)
        {
            var box = solid.Grow(reach, reach, reach).Shift(-p.X, -y, -p.Z);
            foreach (var hull in body.Hulls)
            {
                if (!hull.Hits(box)) continue;
                var points = hull.Clip(box);
                if (points.Count > 0) found.Add(Box.Around(points).Shift(p.X, y, p.Z));
            }
        }
        foreach (var obstacle in inclined)
        {
            var box = obstacle.Relative(new Vec(p.X, y, p.Z), reach, reach, reach);
            foreach (var hull in body.Project(obstacle.Axes))
            {
                if (!hull.Hits(box)) continue;
                var points = hull.Clip(box);
                for (int i = 0; i < points.Count; i++) points[i] = obstacle.Axes.World(points[i]);
                if (points.Count > 0) found.Add(Box.Around(points).Shift(p.X, y, p.Z));
            }
        }
        return found;
    }
}
