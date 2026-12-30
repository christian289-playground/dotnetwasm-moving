using System.Diagnostics;

public enum PlanState { Searching, Smoothing, Found, Blocked, Stuck, NoCabinPose }

/// <summary>
/// 위치 5 cm, 회전 15°, 기울기 30° 격자를 출발지와 목적지 양쪽에서 동시에 넓히는 최단 경로 탐색.
/// 격자의 모든 변은 연속 충돌 검사를 통과해야 한다. 한쪽에서 갈 수 있는 자세가 모두 소진되면 막힌 것이다.
/// </summary>
public sealed class Planner
{
    const double Cell = .05;
    const int Turns = 24;
    const double Angle = Math.PI / 12, Lean = Math.PI / 6;
    // 목적지 방향을 조금 더 믿어 성공하는 길을 빨리 찾는다. 막힘 판정에는 영향이 없다.
    const double Eager = 1.4;

    readonly Scene scene;
    readonly Pose origin;
    readonly double x0, z0;
    readonly int nx, nz, tilts, size;
    readonly double[] lifts;
    readonly float[] cost;
    readonly int[] parent;
    readonly byte[] side, valid;
    /// <summary>격자 칸마다 출발지 쪽과 목적지 쪽에서 살펴본 자세 수.</summary>
    readonly ushort[] reach;
    readonly PriorityQueue<int, float>[] open = [new(), new()];
    readonly (double X, double Z)[] targets = new (double, double)[2];
    readonly double turnCost, tiltCost;
    readonly List<Pose> path = [];
    // 목적지 쪽이 먼저 소진돼도 어디까지 갈 수 있는지 보이도록 출발지 쪽을 이만큼 더 넓힌다.
    int epilogue = 4000;
    bool sealedOff;
    int smoothAt, smoothSpan = 128, passes;

    public PlanState State { get; private set; }
    public int Visited { get; private set; }
    public IReadOnlyList<Pose> Path => path;
    /// <summary>막혔을 때 출발지 쪽에서 목적지에 가장 가까이 간 자세.</summary>
    public Pose Nearest { get; private set; }
    double nearest = double.MaxValue;

    static double[] LiftLevels(Passage passage, double limit)
    {
        double low = Math.Min(limit, passage.Slope > 0 ? .02 : .01);
        if (passage.Slope == 0 && passage.Threshold == 0 && !passage.HasProtrusion) return [low];
        var levels = new SortedSet<double> { low };
        if (passage.Threshold > 0)
        {
            levels.Add(Math.Min(limit, passage.Threshold + .005));
            levels.Add(Math.Min(limit, passage.Threshold + .02));
        }
        if (passage.Slope > 0 || passage.HasProtrusion)
        {
            levels.Add(Math.Min(limit, .14));
            levels.Add(limit);
        }
        return [.. levels];
    }

    public Planner(Scene scene, Pose from, bool allowTilt, double liftLimit)
    {
        (this.scene, origin, Nearest) = (scene, from, from);
        var passage = scene.Passage;
        double left = passage.Region.Min(r => r.X0), back = passage.Region.Min(r => r.Z0);
        x0 = passage.Anchor.X - Math.Floor((passage.Anchor.X - left) / Cell + 1e-6) * Cell;
        z0 = passage.Anchor.Z - Math.Floor((passage.Anchor.Z - back) / Cell + 1e-6) * Cell;
        nx = (int)Math.Floor((passage.Region.Max(r => r.X1) - x0) / Cell + 1e-6) + 1;
        nz = (int)Math.Floor((passage.Region.Max(r => r.Z1) - z0) / Cell + 1e-6) + 1;
        tilts = allowTilt ? 4 : 1;
        lifts = LiftLevels(passage, liftLimit);
        size = nx * nz * Turns * tilts * lifts.Length;
        cost = new float[size];
        Array.Fill(cost, float.MaxValue);
        (parent, side, valid) = (new int[size], new byte[size], new byte[size]);
        reach = new ushort[nx * nz * 2];
        turnCost = scene.Furniture.Radius * Angle / Cell * .6;
        tiltCost = turnCost * 3;
        targets[0] = passage.Goal;
        targets[1] = (from.X, from.Z);

        // 현재 자세에서 연속으로 옮겨 갈 수 있는 주변 격자점만 출발점이 된다.
        int cx = (int)Math.Floor((from.X - x0) / Cell), cz = (int)Math.Floor((from.Z - z0) / Cell);
        int turn = (int)Math.Floor(from.Yaw / Angle), tilt = Math.Min(tilts - 1, (int)Math.Floor(from.Tilt / Lean));
        for (int i = 0; i < 16; i++)
        {
            int ix = cx + (i & 1), iz = cz + (i >> 1 & 1), it = tilt + (i >> 3 & 1);
            if (ix < 0 || iz < 0 || ix >= nx || iz >= nz || it >= tilts) continue;
            // 이미 문지방 위에 든 채로 재탐색할 때 바닥 높이로 강제 복귀하지 않는다.
            for (int il = 0; il < lifts.Length; il++)
            {
                int node = Node(ix, iz, Mod(turn + (i >> 2 & 1)), it, il);
                var pose = Near(At(node), from.Yaw);
                if (scene.Clear(from, pose))
                    Push(node, -1, (float)((Math.Abs(pose.X - from.X) + Math.Abs(pose.Z - from.Z) + Math.Abs(pose.Lift - from.Lift)) / Cell), 0);
            }
        }
        if (open[0].Count == 0) { State = PlanState.Stuck; return; }

        int gx = (int)Math.Round((passage.Goal.X - x0) / Cell), gz = (int)Math.Round((passage.Goal.Z - z0) / Cell);
        bool elevator = passage.Kind == PassageKind.Elevator;
        for (int it = 0; it < tilts && (elevator || open[1].Count == 0); it++)
            for (int t = 0; t < Turns; t++)
            {
                int node = Node(gx, gz, t, it, 0);
                if (!Valid(node) || side[node] != 0) continue;
                // 중심이 승강기 안에 있어도 뒤쪽 끝이 문에 걸리면 문을 닫을 수 없다.
                var p = At(node);
                if (elevator && p.X + scene.Orient(p).Bounds.X0 < .1) continue;
                Push(node, -1, 0, 1);
            }
        if (elevator && open[1].Count == 0) State = PlanState.NoCabinPose;
    }

    /// <summary>한 번이라도 살펴본 칸의 [X, 바닥 높이, Z, 출발지 쪽 수, 목적지 쪽 수].</summary>
    public double[] Reached()
    {
        var cells = new List<double>();
        for (int i = 0; i < nx * nz; i++)
        {
            if (reach[i * 2] + reach[i * 2 + 1] == 0) continue;
            double x = x0 + i / nz * Cell;
            double z = z0 + i % nz * Cell;
            cells.AddRange([x, scene.Passage.Ground(x, z), z, reach[i * 2], reach[i * 2 + 1]]);
        }
        return [.. cells];
    }

    static int Mod(int turn) => ((turn % Turns) + Turns) % Turns;
    int Node(int x, int z, int turn, int tilt, int lift) => (((x * nz + z) * Turns + turn) * tilts + tilt) * lifts.Length + lift;

    Pose At(int node)
    {
        int lift = node % lifts.Length; node /= lifts.Length;
        int tilt = node % tilts; node /= tilts;
        int turn = node % Turns; node /= Turns;
        return new(x0 + node / nz * Cell, z0 + node % nz * Cell, turn * Angle, tilt * Lean, lifts[lift]);
    }

    static Pose Near(Pose p, double yaw) => p with { Yaw = p.Yaw + Math.Round((yaw - p.Yaw) / Math.Tau) * Math.Tau };

    bool Valid(int node)
    {
        if (valid[node] == 0)
        {
            var p = At(node);
            valid[node] = scene.Passage.Inside(p.X, p.Z) && !scene.Hits(p) ? (byte)1 : (byte)2;
        }
        return valid[node] == 1;
    }

    void Push(int node, int from, float g, int s)
    {
        if (g >= cost[node]) return;
        if (side[node] == 0) { Visited++; reach[node / (Turns * tilts * lifts.Length) * 2 + s]++; }
        (cost[node], parent[node], side[node]) = (g, from, (byte)(s + 1));
        var p = At(node);
        double left = scene.Passage.Distance(p.X, p.Z, targets[s]);
        if (s == 0 && left < nearest) (nearest, Nearest) = (left, p);
        open[s].Enqueue(node, g + (float)(left / Cell * Eager));
    }

    /// <summary>화면을 멈추지 않도록 주어진 시간만큼만 계산한다.</summary>
    public PlanState Step(double milliseconds)
    {
        long end = Stopwatch.GetTimestamp() + (long)(milliseconds / 1000 * Stopwatch.Frequency);
        while (State is PlanState.Searching or PlanState.Smoothing)
        {
            if (State == PlanState.Searching) Expand(); else Smooth();
            if (Stopwatch.GetTimestamp() >= end) break;
        }
        return State;
    }

    void Expand()
    {
        int s = sealedOff || open[0].Count <= open[1].Count ? 0 : 1;
        if (!sealedOff && open[1].Count == 0) (sealedOff, s) = (true, 0);
        if (!open[s].TryDequeue(out int node, out float key) || sealedOff && --epilogue < 0) { State = PlanState.Blocked; return; }
        var p = At(node);
        float g = cost[node];
        // 더 짧은 길이 뒤늦게 발견된 이전 대기 항목은 건너뛴다.
        double left = scene.Passage.Distance(p.X, p.Z, targets[s]);
        if (key > g + (float)(left / Cell * Eager) + .001f) return;

        int rest = node, il = rest % lifts.Length; rest /= lifts.Length;
        int it = rest % tilts; rest /= tilts;
        int turn = rest % Turns; rest /= Turns;
        int ix = rest / nz, iz = rest % nz;
        double move = 1 + .12 * it + .1 * il;
        // 낮은 문틀에서는 5 mm 여유로도 통과를 시도하되, 여유 있게 들 수 있으면 그쪽을 먼저 찾는다.
        double sill = scene.Passage.Threshold;
        if (sill > 0 && lifts[^1] >= sill + .01 && lifts[il] >= sill && lifts[il] < sill + .01) move += 1;
        // 한 번의 검사로 여러 이웃 방향이 모두 비었다고 확인되면 변마다 다시 재지 않는다.
        bool roomy = scene.Roomy(p, Cell, Cell, 0, 0, 0);
        if (ix > 0) Try(Node(ix - 1, iz, turn, it, il), move);
        if (ix < nx - 1) Try(Node(ix + 1, iz, turn, it, il), move);
        if (iz > 0) Try(Node(ix, iz - 1, turn, it, il), move);
        if (iz < nz - 1) Try(Node(ix, iz + 1, turn, it, il), move);
        roomy = roomy && scene.Roomy(p, 0, 0, Angle, 0, 0);
        Try(Node(ix, iz, Mod(turn + 1), it, il), turnCost);
        Try(Node(ix, iz, Mod(turn - 1), it, il), turnCost);
        roomy = roomy && tilts > 1 && scene.Roomy(p, 0, 0, 0, Lean, 0);
        if (it > 0) Try(Node(ix, iz, turn, it - 1, il), tiltCost);
        if (it < tilts - 1) Try(Node(ix, iz, turn, it + 1, il), tiltCost);
        roomy = false;
        if (il > 0) Try(Node(ix, iz, turn, it, il - 1), 2);
        if (il < lifts.Length - 1) Try(Node(ix, iz, turn, it, il + 1), 2);

        void Try(int next, double step)
        {
            if (State != PlanState.Searching) return;
            float total = g + (float)step;
            if (side[next] == s + 1 && total >= cost[next]) return;
            if (!Valid(next) || !roomy && !scene.Clear(p, Near(At(next), p.Yaw))) return;
            if (side[next] == 2 - s) Join(s == 0 ? node : next, s == 0 ? next : node);
            else Push(next, node, total, s);
        }
    }

    void Join(int fromStart, int fromGoal)
    {
        for (int n = fromStart; n >= 0; n = parent[n]) path.Add(At(n));
        path.Add(origin);
        path.Reverse();
        for (int n = fromGoal; n >= 0; n = parent[n]) path.Add(At(n));
        for (int i = 1; i < path.Count; i++) path[i] = Near(path[i], path[i - 1].Yaw);
        State = PlanState.Smoothing;
    }

    /// <summary>중간 자세를 건너뛰어도 연속 검사를 통과하면 한 번에 움직인다.</summary>
    void Smooth()
    {
        int to = Math.Min(path.Count - 1, smoothAt + smoothSpan);
        if (to - smoothAt >= 2 && Shorter(smoothAt, to) && scene.Clear(path[smoothAt], path[to]))
            path.RemoveRange(smoothAt + 1, to - smoothAt - 1);
        else if (smoothSpan > 2) { smoothSpan /= 2; return; }
        smoothSpan = 128;
        if (++smoothAt < path.Count - 2) return;
        smoothAt = 0;
        if (++passes == 2) State = PlanState.Found;
    }

    bool Shorter(int from, int to)
    {
        double along = 0;
        for (int i = from; i < to; i++) along += Length(path[i], path[i + 1]);
        return Length(path[from], path[to]) <= along + 1e-6;
    }

    /// <summary>재생 속도를 고르게 하는 움직임의 길이. 회전은 가구 가장자리의 이동으로 환산한다.</summary>
    public double Length(in Pose a, in Pose b)
    {
        double r = scene.Furniture.Radius * .6;
        double dx = b.X - a.X, dz = b.Z - a.Z, yaw = (b.Yaw - a.Yaw) * r, tilt = (b.Tilt - a.Tilt) * r * 1.5, lift = b.Lift - a.Lift;
        return Math.Sqrt(dx * dx + dz * dz + yaw * yaw + tilt * tilt + lift * lift);
    }
}
