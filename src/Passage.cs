using System.Globalization;

public enum PassageKind { Door, Corner, Stairs, SideDoor }

/// <summary>
/// 출입 조건. 치수로 Sculta 코드를 만들고, 그 코드로 생성된 입체를 되받아 충돌 상자로 나눈다.
/// 좌표는 미터, Y가 위쪽이다.
/// </summary>
public sealed class Passage
{
    const double Wall = 0.1, Trim = 0.05, Below = -0.01;
    const double Run = 0.27, Headroom = 2.3;
    const int Steps = 7;

    readonly double width, second;
    readonly double rise;

    public PassageKind Kind { get; }
    public string Code { get; }
    /// <summary>가구 중심이 움직일 수 있는 구역.</summary>
    public Box[] Region { get; }
    public (double X, double Z) Start { get; }
    public (double X, double Z) Goal { get; }
    /// <summary>탐색 격자가 통로 중심선을 지나도록 맞추는 기준점.</summary>
    public (double X, double Z) Anchor { get; }
    public List<Box> Solids { get; } = [];
    public double Slope => rise / Run;

    public Passage(PassageKind kind, double width, double second)
    {
        (Kind, this.width, this.second) = (kind, width, second);
        double w = width, half = width / 2;
        switch (kind)
        {
            case PassageKind.Door:
                Code = Join(
                    $"floor = {B(-2.9, 2.9, -.12, 0, -2.1, 2.1)} | {Oak}",
                    $"walls = {B(-.08, .08, 0, Math.Max(2.4, second + .2), -2.1, 2.1)} | cut({B(-1, 1, Below, second + .01, -half - .01, half + .01)}) | {Plaster}",
                    Frame("x", 0, -.08, .08, second));
                Region = [Flat(-1.7, 1.7, -.9, .9)];
                (Start, Goal, Anchor) = ((-1.5, 0), (1.5, 0), (0, 0));
                break;
            case PassageKind.Corner:
                const double leg = 2.4;
                double outer = w + Wall;
                Code = Join(
                    $"floor = {B(-4.5, outer, -.12, 0, -.6, w + .6)} | add({B(-.6, w + .6, -.12, 0, -4.5, w)}) | {Oak}",
                    $"walls = {B(-leg, outer, 0, second, -leg, outer)} | cut({B(-3, w, Below, 4, 0, w)}) | cut({B(0, w, Below, 4, -3, .5 * w)}) | cut({B(-3, -Wall, Below, 4, -3, -Wall)}) | {Plaster}",
                    $"ceiling = {B(-leg, outer, second, second + .1, -leg, outer)} | cut({B(-3, -Wall, 0, 4, -3, -Wall)}) | {Plaster}");
                Region = [Flat(-3.55, w, 0, w), Flat(0, w, -3.55, w)];
                (Start, Goal, Anchor) = ((-3.4, half), (half, -3.4), (half, half));
                break;
            case PassageKind.Stairs:
                rise = second;
                double top = Steps * rise, end = Steps * Run + 2.3, high = top + Headroom;
                var profile = new List<string> { P(0, 0) };
                for (int i = 0; i < Steps; i++)
                {
                    profile.Add(P(i * Run, (i + 1) * rise));
                    if (i < Steps - 1) profile.Add(P((i + 1) * Run, (i + 1) * rise));
                }
                profile.Add(P(end, top));
                profile.Add(P(end, 0));
                Code = Join(
                    $"floor = {B(-2.6, end, -.12, 0, -half - .5, half + .5)} | {Oak}",
                    $"stairs = extrude2d([{string.Join(", ", profile)}], d0={N(-half)}, d1={N(half)}, plane=\"xz\") | mat(\"stone\", color=(0.56, 0.55, 0.62), roughness=0.7)",
                    $"walls = {B(-.5, end, 0, high, -half - Wall, half + Wall)} | cut({B(-3, 9, Below, 9, -half, half)}) | {Plaster}",
                    $"ceiling = {B(-.5, end, high, high + .1, -half - Wall, half + Wall)} | add({B(-.5, .3, Headroom, high + .05, -half, half)}) | {Plaster}");
                Region = [Flat(-1.8, end - .8, -half, half)];
                (Start, Goal, Anchor) = ((-1.65, 0), (end - 1, 0), (0, 0));
                break;
            default:
                const double lintel = 2.1, ceiling = 2.45;
                Code = Join(
                    $"floor = {B(-3.9, 1.8, -.12, 0, -.1, second + .5)} | add({B(-1.6, 1.8, -.12, 0, -3.2, 0)}) | {Oak}",
                    $"walls = {B(-1.6, 1.8, 0, ceiling, -Wall, second + Wall)} | cut({B(-3, 3, Below, 4, 0, second)}) | cut({B(-half - .01, half + .01, Below, lintel + .01, -1, .5 * second)}) | {Plaster}",
                    Frame("z", 0, -Wall, 0, lintel),
                    $"ceiling = {B(-1.6, 1.8, ceiling, ceiling + .1, -Wall, second + Wall)} | {Plaster}");
                Region = [Flat(-3.1, 1.2, 0, second), Flat(-.7, .7, -2.3, second / 2)];
                (Start, Goal, Anchor) = ((-2.95, second / 2), (0, -2.05), (0, second / 2));
                break;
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
    static string P(double x, double y) => $"({N(x)}, {N(y)})";
    static string Join(params string[] lines) => string.Join('\n', lines);

    // Sculta는 Z축이 위이므로 화면의 Z는 부호를 바꾼 Y가 된다.
    static string B(double x0, double x1, double y0, double y1, double z0, double z1) =>
        $"box({N(x1 - x0)}, {N(z1 - z0)}, {N(y1 - y0)}, at=({N((x0 + x1) / 2)}, {N(-(z0 + z1) / 2)}, {N((y0 + y1) / 2)}))";

    /// <summary>계단코를 이은 경사면의 높이. 평지에서는 0이다.</summary>
    public double Ground(double x) => rise == 0 ? 0 : Math.Clamp((x + Run) * Slope, 0, Steps * rise);

    public bool Inside(double x, double z)
    {
        foreach (var r in Region)
            if (x >= r.X0 - 1e-9 && x <= r.X1 + 1e-9 && z >= r.Z0 - 1e-9 && z <= r.Z1 + 1e-9) return true;
        return false;
    }

    /// <summary>축에 나란한 면만 가진 닫힌 삼각형 입체를 최대 크기의 상자들로 덮는다.</summary>
    public void AddSolid(double[] p)
    {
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
                        if (!Solids.Contains(box)) Solids.Add(box);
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
