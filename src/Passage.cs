using System.Globalization;

public enum PassageKind { Door, Corner, Stairs, SideDoor, Elevator }

/// <summary>
/// 출입 조건. 치수로 Sculta 코드를 만들고, 그 코드로 생성된 입체를 되받아 충돌 상자로 나눈다.
/// 좌표는 미터, Y가 위쪽이다.
/// </summary>
public sealed partial class Passage
{
    const double Wall = 0.1, Trim = 0.05, Below = -0.01, CornerLeg = 2.4;
    const string Sill = "mat(\"sill\", color=(0.91,0.48,0.13), roughness=0.55)";
    const string Metal = "mat(\"metal\", color=(0.53, 0.62, 0.71), metallic=0.52, roughness=0.35)";
    readonly double width;
    readonly Staircase? stairs;

    public PassageKind Kind { get; }
    public string Code { get; }
    /// <summary>가구 중심이 움직일 수 있는 구역.</summary>
    public Box[] Region { get; }
    public (double X, double Z) Start { get; }
    public (double X, double Z) Goal { get; }
    /// <summary>탐색 격자가 통로 중심선을 지나도록 맞추는 기준점.</summary>
    public (double X, double Z) Anchor { get; }
    public List<Box> Solids { get; } = [];
    internal List<Box> Floors { get; } = [];
    internal List<Box> Barriers { get; } = [];
    internal List<InclinedBox> Inclined { get; } = [];
    public double Threshold { get; }
    internal bool HasProtrusion { get; }
    public double Slope => stairs?.Slope ?? 0;

    public Passage(PassageKind kind, double width, double second, double[] options)
    {
        (Kind, this.width) = (kind, width);
        double w = width, half = width / 2;
        switch (kind)
        {
            case PassageKind.Door:
                bool hinged = options[0] != 0;
                double across = hinged ? 2.85 : 1.5;
                Code = Join(
                    $"floor = {B(-3.4, across + 1.9, -.12, 0, -2.1, 2.1)} | {Oak}",
                    $"walls = {B(-.08, .08, 0, Math.Max(2.4, second + .2), -2.1, 2.1)} | cut({B(-1, 1, Below, second + .01, -half - .01, half + .01)}) | {Plaster}",
                    Frame("x", 0, -.08, .08, second));
                Threshold = options[3];
                double sillHalf = options[4] / 2;
                if (Threshold > 0) Code += $"\nsill = {B(-sillHalf, sillHalf, 0, Threshold, -half, half)} | {Sill}";
                HasProtrusion = hinged && options[2] > 0;
                if (hinged)
                {
                    // 경첩 위치를 원점으로 두고 문짝과 손잡이를 같은 각도로 돌린다.
                    int side = options[0] == 1 ? 1 : -1;
                    double span = w - .04, knob = options[2];
                    string swing = $" | rot(0,0,{N(side * options[1])}) | move(0.11,{N(side * (half - .02))},0)";
                    string Leaf(double x0, double x1, double y0, double y1, double z0, double z1) =>
                        B(x0, x1, y0, y1, side > 0 ? z0 : -z1, side > 0 ? z1 : -z0) + swing;
                    Code += $"\nleaf = {Leaf(-.02, .02, Threshold + .005, second - .01, 0, span)} | {Oak}";
                    if (knob > 0) Code += $"\nhandle = {Leaf(-.02 - knob, -.02, .93, .99, span - .17, span - .04)} | {Metal}";
                }
                Region = [Flat(-1.7, across + .2, -1.3, 1.3)];
                (Start, Goal, Anchor) = ((-1.5, 0), (across, 0), (0, 0));
                break;
            case PassageKind.Corner:
                const double leg = CornerLeg;
                HasProtrusion = options[0] > 0;
                double outer = w + Wall;
                Code = Join(
                    $"floor = {B(-5.4, outer, -.12, 0, -.8, w + .8)} | add({B(-.8, w + .8, -.12, 0, -5.3, w)}) | {Oak}",
                    $"walls = {B(-leg, outer, 0, second, -leg, outer)} | cut({B(-3, w, Below, 4, 0, w)}) | cut({B(0, w, Below, 4, -3, .5 * w)}) | cut({B(-3, -Wall, Below, 4, -3, -Wall)}) | {Plaster}",
                    $"ceiling = {B(-leg, outer, second, second + .1, -leg, outer)} | cut({B(-3, -Wall, 0, 4, -3, -Wall)}) | {Plaster}");
                if (options[0] > 0)
                    Code += $"\nhydrant = {B(-1.15, -.55, 0, 1.4, w - options[0], w)} | mat(\"red\", color=(0.72,0.21,0.17))";
                Region = [Flat(-3.65, w, 0, w), Flat(0, w, -3.55, w)];
                (Start, Goal, Anchor) = ((-3.4, half), (half, -3.4), (half, half));
                break;
            case PassageKind.Stairs:
                stairs = new Staircase(w, second, options);
                (Code, Region, Start, Goal, Anchor) = (stairs.Code, stairs.Region, stairs.Start, stairs.Goal, (0, 0));
                break;
            case PassageKind.Elevator:
                double cabin = options[0] / 2, rear = .1 + options[1];
                Code = Join(
                    $"floor = {B(-3.5, .1, -.12, 0, -1.9, 1.9)} | {Oak}",
                    $"floor_cabin = {B(.1, rear, -.12, 0, -cabin, cabin)} | {Metal}",
                    $"walls = {B(-.1, .1, 0, 2.4, -cabin - .35, cabin + .35)} | cut({B(-1, 1, Below, second + .01, -half - .01, half + .01)}) | {Metal}",
                    Frame("x", 0, -.08, .08, second),
                    $"walls_rear = {B(rear, rear + Wall, 0, 2.4, -cabin - Wall, cabin + Wall)} | {Metal}",
                    $"walls_left = {B(.1, rear, 0, 2.4, -cabin - Wall, -cabin)} | {Metal}",
                    $"walls_right = {B(.1, rear, 0, 2.4, cabin, cabin + Wall)} | {Metal}",
                    $"ceiling = {B(.1, rear, 2.4, 2.5, -cabin, cabin)} | {Plaster}");
                HasProtrusion = options[2] > 0;
                if (HasProtrusion) Code += $"\nrail = {B(rear - options[2], rear, .86, .92, -cabin, cabin)} | {Metal}";
                Region = [Flat(-1.8, .1, -1.2, 1.2), Flat(.1, rear, -cabin, cabin)];
                (Start, Goal, Anchor) = ((-1.55, 0), (.1 + options[1] / 2, 0), (0, 0));
                break;
            case PassageKind.SideDoor:
                const double lintel = 2.1, ceiling = 2.45;
                Code = Join(
                    $"floor = {B(-4.9, 1.8, -.12, 0, -.1, second + .5)} | add({B(-1.6, 1.8, -.12, 0, -3.95, 0)}) | {Oak}",
                    $"walls = {B(-1.6, 1.8, 0, ceiling, -Wall, second + Wall)} | cut({B(-3, 3, Below, 4, 0, second)}) | cut({B(-half - .01, half + .01, Below, lintel + .01, -1, .5 * second)}) | {Plaster}",
                    Frame("z", 0, -Wall, 0, lintel),
                    $"ceiling = {B(-1.6, 1.8, ceiling, ceiling + .1, -Wall, second + Wall)} | {Plaster}");
                Threshold = options[0];
                if (Threshold > 0) Code += $"\nsill = {B(-half, half, 0, Threshold, (-Wall - options[1]) / 2, (-Wall + options[1]) / 2)} | {Sill}";
                Region = [Flat(-3.1, 1.2, 0, second), Flat(-.7, .7, -2.3, second / 2)];
                (Start, Goal, Anchor) = ((-2.95, second / 2), (0, -2.05), (0, second / 2));
                break;
            default:
                throw new ArgumentOutOfRangeException(nameof(kind));
        }
    }

    const string Plaster = "mat(\"plaster\", color=(0.74, 0.73, 0.78), roughness=0.88)";
    const string Oak = "mat(\"oak\", color=(0.47, 0.34, 0.24), roughness=0.55)";

    /// <summary>벽 두께를 감싸는 문틀. 안쪽 폭이 통과 폭이다.</summary>
    string Frame(string through, double center, double from, double to, double height)
    {
        double a = center - width / 2, b = center + width / 2;
        // 복도 쪽으로 튀어나오면 복도 폭이 달라지므로 옆문은 방 안쪽으로만 낸다.
        double near = from - .025, far = through == "x" ? to + .025 : to;
        string outer = through == "x"
            ? B(near, far, 0, height + Trim, a - Trim, b + Trim) : B(a - Trim, b + Trim, 0, height + Trim, near, far);
        string inner = through == "x"
            ? B(-1, 1, Below, height, a, b) : B(a, b, Below, height, -1, 1);
        return $"frame = {outer} | cut({inner}) | mat(\"brass\", color=(0.78, 0.60, 0.36), metallic=0.25, roughness=0.42)";
    }

    static Box Flat(double x0, double x1, double z0, double z1) => new(x0, x1, 0, 0, z0, z1);
    static string N(double value) => Math.Round(value, 4).ToString(CultureInfo.InvariantCulture);
    static string Join(params string[] lines) => string.Join('\n', lines);

    // Sculta는 Z축이 위이므로 화면의 Z는 부호를 바꾼 Y가 된다.
    static string B(double x0, double x1, double y0, double y1, double z0, double z1) =>
        $"box({N(x1 - x0)}, {N(z1 - z0)}, {N(y1 - y0)}, at=({N((x0 + x1) / 2)}, {N(-(z0 + z1) / 2)}, {N((y0 + y1) / 2)}))";

    /// <summary>계단코를 이은 경사면의 높이. 평지에서는 0이다.</summary>
    public double Ground(double x, double z) => stairs?.Ground(x, z) ?? 0;

    public double HeightChange(double xMin, double zMin, double zMax, double dx, double dz) =>
        stairs?.HeightChange(xMin, zMin, zMax, dx, dz) ?? 0;

    public double Distance(double x, double z, (double X, double Z) target) =>
        Math.Abs(x - target.X) + Math.Abs(z - target.Z) + (stairs?.Detour(x, z, target.X, target.Z) ?? 0);

    // 포장이나 손이 입구 벽·되돌림 계단 분리벽에 겹치지 않는 준비 위치.
    internal (double X, double Z) LoadingPoint(Box bounds)
    {
        if (Kind == PassageKind.Corner) return (Math.Min(Start.X, -CornerLeg - bounds.X1 - .04), Start.Z);
        if (stairs is not null) return stairs.LoadingPoint(bounds);
        return Start;
    }

    public bool Inside(double x, double z)
    {
        foreach (var r in Region)
            if (x >= r.X0 - 1e-9 && x <= r.X1 + 1e-9 && z >= r.Z0 - 1e-9 && z <= r.Z1 + 1e-9) return true;
        return false;
    }

    /// <summary>기울어진 직육면체는 방향을 보존하고 나머지 입체는 축 정렬 상자들로 분해한다.</summary>
    public void AddSolid(double[] p, int surface)
    {
        if (InclinedBox.Read(p) is { } tilted)
        {
            Inclined.Add(tilted);
            return;
        }
        for (int i = 0; i < p.Length; i++) p[i] = Math.Round(p[i], 4);
        var axes = new double[3][];
        for (int a = 0; a < 3; a++)
            axes[a] = [.. Enumerable.Range(0, p.Length / 3).Select(i => p[i * 3 + a]).Distinct().Order()];
        int nx = axes[0].Length - 1, ny = axes[1].Length - 1, nz = axes[2].Length - 1;
        var filled = new bool[nx, ny, nz];

        // X 방향 면을 지날 때마다 안팎이 바뀐다. 표본점은 삼각형 대각선을 피한다.
        for (int t = 0; t < p.Length; t += 9)
        {
            if (p[t] != p[t + 3] || p[t] != p[t + 6])
            {
                if ((p[t + 1] != p[t + 4] || p[t + 1] != p[t + 7]) && (p[t + 2] != p[t + 5] || p[t + 2] != p[t + 8]))
                    throw new ArgumentException("축에 나란하지 않은 벽은 충돌 상자로 나눌 수 없습니다.");
                continue;
            }
            int from = Array.BinarySearch(axes[0], p[t]);
            for (int y = 0; y < ny; y++)
                for (int z = 0; z < nz; z++)
                {
                    double py = axes[1][y] + (axes[1][y + 1] - axes[1][y]) * .41421;
                    double pz = axes[2][z] + (axes[2][z + 1] - axes[2][z]) * .27183;
                    double a = Side(t + 1, t + 4), b = Side(t + 4, t + 7), c = Side(t + 7, t + 1);
                    if (a > 0 != b > 0 || b > 0 != c > 0) continue;
                    for (int x = from; x < nx; x++) filled[x, y, z] ^= true;

                    double Side(int i, int j) => (p[j] - p[i]) * (pz - p[i + 1]) - (p[j + 1] - p[i + 1]) * (py - p[i]);
                }
        }

        var covered = new bool[nx, ny, nz];
        int[][] orders = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];
        for (int x = 0; x < nx; x++)
            for (int y = 0; y < ny; y++)
                for (int z = 0; z < nz; z++)
                {
                    if (!filled[x, y, z] || covered[x, y, z]) continue;
                    foreach (var order in orders)
                    {
                        int[] lo = [x, y, z], hi = [x, y, z];
                        foreach (int axis in order)
                        {
                            while (Grow(lo, hi, axis, -1)) lo[axis]--;
                            while (Grow(lo, hi, axis, 1)) hi[axis]++;
                        }
                        var box = new Box(axes[0][lo[0]], axes[0][hi[0] + 1], axes[1][lo[1]], axes[1][hi[1] + 1], axes[2][lo[2]], axes[2][hi[2] + 1]);
                        // 0: 장애물, 1: 밟을 수 있는 단·문턱, 2: 기준 바닥. 단과 문턱도 짐에는 장애물이다.
                        if (surface != 2 && !Solids.Contains(box)) Solids.Add(box);
                        var target = surface == 0 ? Barriers : Floors;
                        if (!target.Contains(box)) target.Add(box);
                        for (int i = lo[0]; i <= hi[0]; i++)
                            for (int j = lo[1]; j <= hi[1]; j++)
                                for (int k = lo[2]; k <= hi[2]; k++) covered[i, j, k] = true;
                    }
                }

        bool Grow(int[] lo, int[] hi, int axis, int step)
        {
            int at = step < 0 ? lo[axis] - 1 : hi[axis] + 1;
            if (at < 0 || at >= filled.GetLength(axis)) return false;
            int[] from = [.. lo], to = [.. hi];
            from[axis] = to[axis] = at;
            for (int i = from[0]; i <= to[0]; i++)
                for (int j = from[1]; j <= to[1]; j++)
                    for (int k = from[2]; k <= to[2]; k++)
                        if (!filled[i, j, k]) return false;
            return true;
        }
    }
}
