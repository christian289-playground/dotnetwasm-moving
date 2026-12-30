internal enum CarryFault { None, Reach, Arm, Body, Footing, Balance, Overload, Overlap, Load }

/// <summary>작업자의 머리·몸통·팔·다리·발을 나타내는 두께 있는 선분.</summary>
internal readonly record struct Limb(Vec A, Vec B, double Radius)
{
    // 부재의 반지름만큼 넓힌 장애물에 중심선이 들어오는지 검사한다. 모서리는 보수적으로 판정한다.
    public bool Intersects(in Box b, double gap, out Vec point)
    {
        double r = Radius + gap, lo = 0, hi = 1;
        point = default;
        if (!Slab(A.X, B.X, b.X0 - r, b.X1 + r, ref lo, ref hi) ||
            !Slab(A.Y, B.Y, b.Y0 - r, b.Y1 + r, ref lo, ref hi) ||
            !Slab(A.Z, B.Z, b.Z0 - r, b.Z1 + r, ref lo, ref hi)) return false;
        point = A + (B - A) * ((lo + hi) / 2);
        return true;

        static bool Slab(double a, double b, double min, double max, ref double lo, ref double hi)
        {
            double d = b - a;
            if (Math.Abs(d) < 1e-10) return a > min && a < max;
            if (d < 0) (min, max) = (max, min);
            lo = Math.Max(lo, (min - a) / d);
            hi = Math.Min(hi, (max - a) / d);
            return lo < hi;
        }
    }

    public bool Touches(in Limb other)
    {
        var u = B - A;
        var v = other.B - other.A;
        var w = A - other.A;
        double uu = Vec.Dot(u, u), uv = Vec.Dot(u, v), vv = Vec.Dot(v, v);
        double uw = Vec.Dot(u, w), vw = Vec.Dot(v, w), det = uu * vv - uv * uv;
        double s = det < 1e-12 ? 0 : Math.Clamp((uv * vw - vv * uw) / det, 0, 1);
        double t = vv < 1e-12 ? 0 : Math.Clamp((uv * s + vw) / vv, 0, 1);
        if (uu > 1e-12) s = Math.Clamp((uv * t - uw) / uu, 0, 1);
        var diff = w + u * s - v * t;
        double distance = Radius + other.Radius;
        return Vec.Dot(diff, diff) < distance * distance;
    }
}

internal sealed class Carrier
{
    static readonly Vec Up = new(0, 1, 0);
    public readonly Limb[] Parts = new Limb[14];
    public Box Bounds { get; private set; }
    public CarryFault Fault { get; set; }
    public double Extension { get; private set; }
    public Vec Outward { get; private set; }

    // 발바닥 아래의 디딤판·문턱 중 가장 높은 곳에 디딘다. 발 중심이 바닥 밖이면 지지할 수 없다.
    static double FootLevel(List<Box> floors, Vec foot, Vec outward, ref bool supported)
    {
        double height = 0;
        bool inside = false;
        double dx = .07 + .08 * Math.Abs(outward.X), dz = .07 + .08 * Math.Abs(outward.Z);
        foreach (var floor in floors)
        {
            if (foot.X + dx < floor.X0 || foot.X - dx > floor.X1 || foot.Z + dz < floor.Z0 || foot.Z - dz > floor.Z1) continue;
            inside |= foot.X >= floor.X0 && foot.X <= floor.X1 && foot.Z >= floor.Z0 && foot.Z <= floor.Z1;
            height = Math.Max(height, floor.Y1);
        }
        supported &= inside;
        return height;
    }

    public void Stand(Passage passage, CarryLoad load, int index, Vec origin, Oriented body)
    {
        bool across = load.AcrossX[index];
        int sign = index % 2 == 0 ? -1 : 1;
        var along = across ? body.Right : body.Forward;
        var lateral = across ? body.Forward : body.Right;
        var normal = Outward = along * sign;
        var box = load.Envelope;
        var axes = body.Rotation;
        var local = axes.Project(normal);
        double extent = Math.Abs(local.X) * box.X1 + Math.Abs(local.Y) * box.Y1 + Math.Abs(local.Z) * box.Z1;
        Vec palm0 = origin + axes.World(load.Palms[2 * index]), palm1 = origin + axes.World(load.Palms[2 * index + 1]);
        var basePoint = new Vec(origin.X, 0, origin.Z) + normal * (extent + .36);
        double width = load.Breadth, height = load.Height;
        var stance = lateral * (width * .27);
        bool supported = true;
        double level0 = FootLevel(passage.Floors, basePoint - stance, normal, ref supported);
        double level1 = FootLevel(passage.Floors, basePoint + stance, normal, ref supported);
        double ground = Math.Max(level0, level1);
        Fault = supported && Math.Abs(level0 - level1) <= .42 ? CarryFault.None : CarryFault.Footing;
        // 낮은 손 위치에서는 무릎을 굽힌다. 몸통은 짐과 함께 눕지 않는다.
        double drop = Math.Clamp(ground + height * .82 - Math.Min(palm0.Y, palm1.Y) - .55, 0, height * .42);
        var shoulder = basePoint - normal * .055 + Up * (ground + height * .82 - drop);
        var hip = basePoint + normal * (.035 + .1 * drop) + Up * (ground + height * .51 - .68 * drop);
        var spread = lateral * (width * .5 - .062);
        var hips = lateral * (width * .21);
        Parts[0] = new(shoulder + Up * .126, shoulder + Up * (height * .18 - .105), .105);
        Parts[1] = new(hip, shoulder - Up * .07, width * .31);
        Parts[2] = new(shoulder - spread, shoulder + spread, .062);
        Parts[3] = new(hip - hips, hip + hips, .096);
        Extension = 0;
        for (int i = 0; i < 2; i++)
        {
            int side = i == 0 ? -1 : 1;
            var ankle = basePoint + stance * side + Up * ((i == 0 ? level0 : level1) + .06);
            var joint = hip + hips * side;
            var knee = (ankle + joint) * .5 - normal * (.035 + .23 * drop);
            Parts[8 + 2 * i] = new(joint, knee, .081);
            Parts[9 + 2 * i] = new(knee, ankle, .059);
            Parts[12 + i] = new(ankle + normal * .055, ankle - normal * .098, .06);

            // 같은 길이의 위팔과 아래팔로 손까지 잇는다. 팔꿈치는 몸 바깥쪽으로 굽힌다.
            var start = shoulder + spread * side;
            var hand = i == 0 ? palm0 : palm1;
            var arm = hand - start;
            double length = arm.Length;
            Extension = Math.Max(Extension, length);
            if (length > load.Reach + 1e-7) Fault = CarryFault.Reach;
            var hint = normal + lateral * (side * .52) - Up;
            var bend = hint - arm * (Vec.Dot(arm, hint) / Math.Max(1e-12, length * length));
            double offset = .5 * Math.Sqrt(Math.Max(0, load.Reach * load.Reach - length * length));
            var elbow = (start + hand) * .5 + bend * (offset / Math.Max(1e-9, bend.Length));
            Parts[4 + 2 * i] = new(start, elbow, .054);
            Parts[5 + 2 * i] = new(elbow, hand, .043);
            // 손이 닿는 끝부분 이외에 팔이 짐 반대편으로 관통하는 자세는 허용하지 않는다.
            var forearm = new Limb(axes.Project(elbow - origin), axes.Project(hand - origin), .008);
            if (Fault == CarryFault.None && forearm.Intersects(box, 0, out _)) Fault = CarryFault.Load;
        }
        double x0 = double.MaxValue, x1 = double.MinValue, y0 = x0, y1 = x1, z0 = x0, z1 = x1;
        foreach (ref readonly var b in Parts.AsSpan())
        {
            x0 = Math.Min(x0, Math.Min(b.A.X, b.B.X) - b.Radius);
            x1 = Math.Max(x1, Math.Max(b.A.X, b.B.X) + b.Radius);
            y0 = Math.Min(y0, Math.Min(b.A.Y, b.B.Y) - b.Radius);
            y1 = Math.Max(y1, Math.Max(b.A.Y, b.B.Y) + b.Radius);
            z0 = Math.Min(z0, Math.Min(b.A.Z, b.B.Z) - b.Radius);
            z1 = Math.Max(z1, Math.Max(b.A.Z, b.B.Z) + b.Radius);
        }
        Bounds = new(x0, x1, y0, y1, z0, z1);
    }

    public bool Overlaps(Carrier other)
    {
        if (!Bounds.Overlaps(other.Bounds)) return false;
        foreach (ref readonly var a in Parts.AsSpan())
            foreach (ref readonly var b in other.Parts.AsSpan())
                if (a.Touches(b)) return true;
        return false;
    }

    public CarryFault Obstruction(Passage passage, double margin, List<Box>? marks = null)
    {
        var bounds = Bounds.Grow(margin, margin, margin);
        foreach (var wall in passage.Barriers)
        {
            if (!wall.Overlaps(bounds)) continue;
            for (int i = 0; i < Parts.Length; i++)
                if (Parts[i].Intersects(wall, margin, out var hit)) return Contact(i, hit, marks);
        }
        foreach (var obstacle in passage.Inclined)
        {
            if (!obstacle.Bounds.Overlaps(bounds)) continue;
            var axes = obstacle.Axes;
            var local = obstacle.Relative(default, margin, margin, margin);
            for (int i = 0; i < Parts.Length; i++)
            {
                var part = Parts[i];
                var limb = new Limb(axes.Project(part.A), axes.Project(part.B), part.Radius);
                if (limb.Intersects(local, 0, out var hit)) return Contact(i, axes.World(hit), marks);
            }
        }
        return CarryFault.None;
    }

    static CarryFault Contact(int index, Vec point, List<Box>? marks)
    {
        marks?.Add(new Box(point.X, point.X, point.Y, point.Y, point.Z, point.Z).Grow(.05, .05, .05));
        return index is >= 4 and < 8 ? CarryFault.Arm : CarryFault.Body;
    }
}
