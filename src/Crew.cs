/// <summary>통로별 작업 자세와 하중. 폭 측정용 장면과 화면의 마지막 자세를 섞지 않는다.</summary>
internal sealed class Crew
{
    readonly Passage passage;
    readonly CarryLoad load;
    readonly Carrier[] people;
    readonly double[] forces, frame;
    Pose? previous;
    CarryFault fault;
    Vec center;
    bool balanced;

    public Crew(Passage passage, CarryLoad load)
    {
        this.passage = passage;
        this.load = load;
        people = new Carrier[load.AcrossX.Length];
        for (int i = 0; i < people.Length; i++) people[i] = new Carrier();
        forces = new double[load.Palms.Length];
        frame = new double[7 + people.Length * (6 + 7 * people[0].Parts.Length)];
    }

    public CarryFault Evaluate(in Pose p, Oriented body, double y)
    {
        if (previous == p) return fault;
        // 수직 하중의 분담은 평행 이동이나 수평 회전에는 변하지 않는다.
        if (previous?.Tilt != p.Tilt) balanced = load.Reactions(body.Rotation, forces);
        previous = p;
        var origin = new Vec(p.X, y, p.Z);
        center = origin + body.Rotation.World(load.Center);
        fault = balanced ? CarryFault.None : CarryFault.Balance;
        for (int i = 0; i < people.Length; i++)
        {
            var worker = people[i];
            worker.Stand(passage, load, i, origin, body);
            if (!balanced) worker.Fault = CarryFault.Balance;
            else if (load.Limit > 0 && forces[2 * i] + forces[2 * i + 1] > load.Limit + 1e-7)
                worker.Fault = CarryFault.Overload;
            else if (worker.Fault == CarryFault.None)
                worker.Fault = worker.Obstruction(passage, 0);
            for (int j = 0; j < i; j++)
                if (worker.Fault == CarryFault.None && people[j].Fault == CarryFault.None && worker.Overlaps(people[j]))
                    worker.Fault = people[j].Fault = CarryFault.Overlap;
            if (fault == CarryFault.None || worker.Fault == CarryFault.Overload) fault = worker.Fault;
        }
        return fault;
    }

    public bool Near(double margin, List<Box>? marks = null)
    {
        bool found = false;
        foreach (var worker in people)
        {
            if (worker.Obstruction(passage, margin, marks) == CarryFault.None) continue;
            if (marks is null) return true;
            found = true;
        }
        return found;
    }

    public (int Index, double Force) Heaviest()
    {
        int index = 0;
        double peak = 0;
        for (int i = 0; i < people.Length; i++)
        {
            double sum = forces[i * 2] + forces[i * 2 + 1];
            if (sum > peak) (index, peak) = (i, sum);
        }
        return (index, peak);
    }

    public bool InsideCabin()
    {
        foreach (var worker in people) if (worker.Bounds.X0 < .1) return false;
        return true;
    }

    // 머리부터 발까지, 충돌 검사와 동일한 선분을 한 번에 보낸다. 평형이 불가능하면 분담값을 비운다.
    public double[] Frame()
    {
        frame[0] = (int)fault;
        frame[1] = load.Mass;
        frame[2] = load.Mass * CarryLoad.Gravity;
        (frame[3], frame[4], frame[5]) = (center.X, center.Y, center.Z);
        frame[6] = people.Length;
        int k = 7;
        for (int i = 0; i < people.Length; i++)
        {
            var worker = people[i];
            frame[k++] = (int)worker.Fault;
            frame[k++] = balanced ? forces[2 * i] : -1;
            frame[k++] = balanced ? forces[2 * i + 1] : -1;
            frame[k++] = worker.Extension;
            frame[k++] = worker.Outward.X;
            frame[k++] = worker.Outward.Z;
            foreach (ref readonly var part in worker.Parts.AsSpan())
            {
                frame[k++] = part.A.X; frame[k++] = part.A.Y; frame[k++] = part.A.Z;
                frame[k++] = part.B.X; frame[k++] = part.B.Y; frame[k++] = part.B.Z;
                frame[k++] = part.Radius;
            }
        }
        return frame;
    }
}
