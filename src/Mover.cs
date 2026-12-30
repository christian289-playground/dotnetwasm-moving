using System.Runtime.InteropServices.JavaScript;

/// <summary>화면에서 부르는 진입점. 각도는 도, 길이는 미터로 주고받는다.</summary>
public static partial class Mover
{
    static readonly List<Furniture> furniture = [];
    static Furniture selected = null!;
    static Passage draft = null!;
    static Scene scene = null!;
    static Pose pose;
    static Planner? planner;
    static double[] marks = [];

    [JSExport]
    public static double[] AddFurniture(double[] hullPoints, int[] counts, bool tiltsAroundX, double[] surface)
    {
        var item = new Furniture(hullPoints, counts, tiltsAroundX);
        furniture.Add(item);
        return [item.CenterX, item.CenterY, item.CenterZ, item.Overhang(surface)];
    }

    /// <summary>기본 자세의 운반 외곽 치수와 화면에 그릴 포장·손 상자 좌표를 한 번에 보낸다.</summary>
    [JSExport]
    public static double[] Equip(int item, double padding, int grip, double space, double height)
    {
        List<Box> zones = [];
        selected = furniture[item].Prepare(padding, grip, space, height, zones);
        var b = selected.Orient(0, 0).Bounds;
        return [b.X1 - b.X0, b.Z1 - b.Z0, b.Y1 - b.Y0, .. Flatten(zones)];
    }

    /// <summary>포장과 손 공간을 포함한 운반 외곽의 가장 얇은 방향.</summary>
    [JSExport]
    public static double Thinnest(bool allowTilt)
    {
        double thin = double.MaxValue;
        for (int tilt = 0; tilt <= (allowTilt ? 90 : 0); tilt += 30)
            for (int yaw = 0; yaw < 180; yaw += 3)
            {
                var b = selected.Orient(Radians(yaw), Radians(tilt)).Bounds;
                thin = Math.Min(thin, b.Z1 - b.Z0);
            }
        return thin;
    }

    /// <summary>새 출입 조건의 Sculta 코드. 생성한 입체는 AddSolid로 돌려받는다.</summary>
    [JSExport]
    public static string Design(int kind, double width, double second, double[] options)
    {
        draft = new Passage((PassageKind)kind, width, second, options);
        return draft.Code;
    }

    [JSExport]
    public static void AddSolid(double[] triangles) => draft.AddSolid(triangles);

    /// <summary>가구만 바꾸면 폭 측정 중인 초안 대신 화면의 통로를 그대로 사용한다.</summary>
    [JSExport]
    public static double[] Apply(bool newPassage)
    {
        scene = new Scene(newPassage ? draft : scene.Passage, selected);
        planner = null;
        return Reset();
    }

    [JSExport]
    public static int SolidCount() => scene.Passage.Solids.Count + scene.Passage.Inclined.Count;

    /// <summary>출발지와 도착지의 바닥 좌표.</summary>
    [JSExport]
    public static double[] Ends()
    {
        var p = scene.Passage;
        var start = StartPose(scene);
        return [start.X, p.Ground(start.X, start.Z), start.Z, p.Goal.X, p.Ground(p.Goal.X, p.Goal.Z), p.Goal.Z];
    }

    [JSExport]
    public static double[] Reset()
    {
        pose = StartPose(scene);
        return State(false);
    }

    static Pose StartPose(Scene s)
    {
        var start = s.Passage.LoadingPoint(s.Furniture.Orient(0, 0).Bounds);
        return new(start.X, start.Z, 0, 0, .01);
    }

    static double[] State(bool blocked) =>
        [pose.X, scene.Height(pose), pose.Z, Degrees(pose.Yaw), Degrees(pose.Tilt), pose.Lift, scene.Clearance(pose), blocked ? 1 : 0];

    /// <summary>목표 자세로 연속해서 움직인다. 벽에 막히면 남은 이동을 축별로 나눠 벽을 따라 미끄러진다.</summary>
    [JSExport]
    public static double[] MoveTo(double x, double z, double yaw, double tilt, double lift)
    {
        var target = new Pose(x, z, Radians(yaw), Radians(tilt), lift);
        marks = [];
        var reached = scene.Advance(pose, target);
        bool blocked = reached != target;
        if (blocked)
        {
            reached = scene.Advance(reached, reached with { X = x });
            reached = scene.Advance(reached, reached with { Z = z });
        }
        pose = reached;
        if (blocked) Mark(pose);
        return State(blocked);
    }

    static void Mark(in Pose at)
    {
        var found = scene.Contacts(at, .012);
        marks = Flatten(found.Count > 0 ? found : scene.Contacts(at, .04));
    }

    /// <summary>마지막으로 막힌 곳. 상자마다 최소·최대 좌표 여섯 개다.</summary>
    [JSExport]
    public static double[] Contacts() => marks;

    [JSExport]
    public static void Plan(bool allowTilt, double liftLimit) => planner = new Planner(scene, pose, allowTilt, liftLimit);

    /// <summary>화면의 장면은 그대로 두고 방금 만든 출입 조건을 출발 자세부터 시험한다.</summary>
    [JSExport]
    public static void PlanDraft(bool allowTilt, double liftLimit)
    {
        var trial = new Scene(draft, selected);
        planner = new Planner(trial, StartPose(trial), allowTilt, liftLimit);
    }

    [JSExport]
    public static int Step(double milliseconds) => (int)planner!.Step(milliseconds);

    [JSExport]
    public static int Visited() => planner!.Visited;

    [JSExport]
    public static double[] Reached() => planner!.Reached();

    /// <summary>경로를 5 cm 이하로 나눈 자세마다 [진행 거리, X, 중심 높이, Z, 회전, 기울기].</summary>
    [JSExport]
    public static double[] Path()
    {
        var path = planner!.Path;
        var rows = new List<double>();
        double travelled = 0;
        for (int i = 1; i < path.Count; i++)
        {
            double length = planner.Length(path[i - 1], path[i]);
            int parts = Math.Max(1, (int)Math.Ceiling(length / .05));
            for (int k = i == 1 ? 0 : 1; k <= parts; k++)
            {
                double t = (double)k / parts;
                var p = Pose.Lerp(path[i - 1], path[i], t);
                rows.AddRange([travelled + length * t, p.X, scene.Height(p), p.Z, Degrees(p.Yaw), Degrees(p.Tilt)]);
            }
            travelled += length;
        }
        return [.. rows];
    }

    /// <summary>찾은 경로의 한 지점으로 옮긴다.</summary>
    [JSExport]
    public static double[] Follow(double distance)
    {
        var path = planner!.Path;
        marks = [];
        pose = path[^1];
        for (int i = 1; i < path.Count; i++)
        {
            double length = planner.Length(path[i - 1], path[i]);
            if (distance <= length)
            {
                pose = length == 0 ? path[i] : Pose.Lerp(path[i - 1], path[i], Math.Max(0, distance / length));
                break;
            }
            distance -= length;
        }
        return State(false);
    }

    /// <summary>현재 자세에서 가장 가까운 장애물 쪽의 가구 표면을 표시한다.</summary>
    [JSExport]
    public static double[] TightSpots() => Flatten(scene.Contacts(pose, scene.Clearance(pose) + .002));

    /// <summary>다듬은 경로의 [통과 여부, 최소 여유 표본, 검사 횟수, 동작 수, 해당 재생 위치].</summary>
    [JSExport]
    public static double[] VerifyPath()
    {
        var path = planner!.Path;
        long before = scene.Checks;
        bool clear = true;
        double least = double.MaxValue, travelled = 0, tightAt = 0;
        for (int i = 1; i < path.Count; i++)
        {
            clear &= scene.Clear(path[i - 1], path[i]);
            double length = planner.Length(path[i - 1], path[i]);
            int parts = Math.Max(1, (int)Math.Ceiling(length / .04));
            for (int k = i == 1 ? 0 : 1; k <= parts; k++)
            {
                double t = (double)k / parts;
                double gap = scene.Clearance(Pose.Lerp(path[i - 1], path[i], t));
                if (gap < least) (least, tightAt) = (gap, travelled + length * t);
            }
            travelled += length;
        }
        return [clear ? 1 : 0, least, scene.Checks - before, path.Count - 1, tightAt];
    }

    /// <summary>막힌 탐색에서 목적지에 가장 가까이 간 자세와 닿은 곳을 보여 준다.</summary>
    [JSExport]
    public static double[] ShowNearest()
    {
        var reached = planner!.Nearest;
        var ahead = scene.Passage.Goal;
        // 표시만 목적지 쪽으로 밀어 본다. 가구의 실제 자세는 바뀌지 않는다.
        double length = Math.Max(Math.Abs(ahead.X - reached.X), Math.Abs(ahead.Z - reached.Z));
        double step = Math.Min(1, .1 / Math.Max(length, .1));
        var stop = scene.Advance(reached, reached with { X = reached.X + (ahead.X - reached.X) * step });
        stop = scene.Advance(stop, stop with { Z = stop.Z + (ahead.Z - stop.Z) * step });
        Mark(stop);
        return [stop.X, scene.Height(stop), stop.Z, Degrees(stop.Yaw), Degrees(stop.Tilt), stop.Lift, scene.Clearance(stop), 1];
    }

    static double[] Flatten(IEnumerable<Box> boxes) => [.. boxes.SelectMany(b => new[] { b.X0, b.X1, b.Y0, b.Y1, b.Z0, b.Z1 })];
    static double Radians(double degrees) => degrees * Math.PI / 180;
    static double Degrees(double radians) => radians * 180 / Math.PI;
}
