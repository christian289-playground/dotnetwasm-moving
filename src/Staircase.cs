public sealed partial class Passage
{
    enum StairShape { Single, Straight, Corner, Return }

    /// <summary>첫 구간은 +X, 꺾이는 구간은 -Z, 되돌아오는 구간은 -X로 오른다.</summary>
    sealed class Staircase
    {
        const double Divider = .2, Exit = 3.15;
        const string Stone = "mat(\"stone\", color=(0.67, 0.66, 0.69), roughness=0.74)";
        const string Rail = "mat(\"handrail\", color=(0.91, 0.56, 0.23), metallic=0.24, roughness=0.38)";
        const string Steel = "mat(\"steel\", color=(0.30, 0.34, 0.42), metallic=0.46, roughness=0.42)";
        readonly StairShape shape;
        readonly double half, length, height, depth;
        public double Slope { get; }
        public string Code { get; }
        public Box[] Region { get; }
        public (double X, double Z) Start { get; }
        public (double X, double Z) Goal { get; }

        public Staircase(double width, double rise, double[] settings)
        {
            shape = (StairShape)settings[0];
            int steps = (int)settings[1], rails = (int)settings[4];
            double run = settings[2], railHeight = settings[5], inset = settings[6], beam = settings[7];
            half = width / 2;
            length = steps * run;
            height = steps * rise;
            Slope = rise / run;
            depth = settings[3];
            double high = (shape == StairShape.Single ? height : 2 * height) + 2.4;
            double far = length + depth, back = half - depth, other = -width - Divider;
            bool returning = shape == StairShape.Return;
            Start = (-1.65, returning ? Math.Max(0, .46 - half) : 0);
            var parts = new List<string>();
            var zones = new List<Box> { Flat(-1.8, -.45, returning ? -half : -half - .45, half + .45) };
            Add("floor", B(-3.5, run, -.12, 0, returning ? -half : -half - .9, half + .9), Oak);
            Add("ceiling_beam", B(-.45, 0, beam, beam + .22, -half - Wall, half + Wall), Plaster);
            Flight(0, 0, 0, 0, shape == StairShape.Single);
            switch (shape)
            {
                case StairShape.Single:
                    Goal = (length + 1.25, 0);
                    break;
                case StairShape.Straight:
                    Landing(-half, half);
                    Side(-half - Wall, -half, -1);
                    Side(half, half + Wall, 1);
                    Flight(far, 0, 0, height, true);
                    Goal = (far + length + 1.25, 0);
                    break;
                case StairShape.Corner:
                    Landing(back, half);
                    Side(half, half + Wall, 1);
                    EndWall(back, half, 1);
                    if (depth > width + .0001)
                    {
                        EndWall(back, -half, -1);
                        Add("walls", B(length, far - width, height - .15, high, back - Wall, back), Plaster);
                    }
                    if ((rails & 1) != 0)
                    {
                        LandingRail(length, length + inset, -half + inset - .05, -half + inset);
                        LandingRail(length + inset - .05, length + inset, -half, -half + inset);
                        if (depth > width + .0001)
                        {
                            LandingRail(length, far - width + inset, back + inset - .05, back + inset);
                            LandingRail(far - width + inset - .05, far - width + inset, back, back + inset);
                        }
                    }
                    Flight(far - half, back, 90, height, true);
                    Goal = (far - half, back - length - 1.25);
                    break;
                default:
                    Landing(other - half, half);
                    Side(other - half - Wall, other - half, 1);
                    Side(half, half + Wall, 1);
                    EndWall(other - half, half, 1);
                    Add("walls_divider", B(-3.5, length, -.12, high, -half - Divider, -half), Plaster);
                    if ((rails & 1) != 0)
                    {
                        LandingRail(length + inset - .05, length + inset, -half - Divider - inset, -half + inset);
                        LandingRail(length, length + inset, -half + inset - .05, -half + inset);
                        LandingRail(length, length + inset, -half - Divider - inset, -half - Divider - inset + .05);
                    }
                    Flight(length, other, 180, height, true);
                    Goal = (-1.25, other);
                    break;
            }
            Code = string.Join('\n', parts);
            Region = [.. zones];

            void Add(string name, string solid, string material) => parts.Add($"{name}_{parts.Count} = {solid} | {material}");

            void Landing(double z0, double z1)
            {
                zones.Add(Flat(length, far, z0, z1));
                Add("landing", B(length, far, height - rise - .05, height, z0, z1), Oak);
                Add("ceiling", B(length, far, high, high + .1, z0, z1), Plaster);
            }

            void LandingRail(double x0, double x1, double z0, double z1) =>
                Add("rail", B(x0, x1, height + railHeight - .05, height + railHeight, z0, z1), Rail);

            void Side(double z0, double z1, int side)
            {
                Add("walls", B(length, far, height - .15, high, z0, z1), Plaster);
                if ((rails & (side < 0 ? 1 : 2)) == 0) return;
                double edge = z1 <= -half ? z1 + inset - .05 : z0 - inset;
                LandingRail(length, far, edge, edge + .05);
            }

            void EndWall(double z0, double z1, int side)
            {
                double x = side < 0 ? length - Wall : far;
                Add("walls", B(x, x + Wall, height - .15, high, z0, z1), Plaster);
                if ((rails & (side < 0 ? 1 : 2)) == 0) return;
                double edge = side < 0 ? length + inset - .05 : far - inset;
                LandingRail(edge, edge + .05, z0, z1);
                if (side > 0)
                {
                    LandingPost(edge + .025, z1 - inset + .025);
                    if (returning) LandingPost(edge + .025, z0 + inset - .025);
                }
            }

            void LandingPost(double x, double z)
            {
                Add("post", B(x - .018, x + .018, height, height + railHeight - .025, z - .018, z + .018), Steel);
            }

            // 모든 단, 벽, 기둥과 경사진 손잡이를 같은 지역 좌표로 만들고 한 번에 방향을 바꾼다.
            void Flight(double x, double z, int angle, double bottom, bool last)
            {
                double begin = bottom == 0 ? -.45 : 0, end = length + (last ? Exit : 0);
                double limit = last ? end - .75 : end;
                zones.Add(angle switch
                {
                    90 => Flat(x - half, x + half, z - limit, z),
                    180 => Flat(x - limit, x, z - half, z + half),
                    _ => Flat(x + begin, x + limit, -half, half)
                });
                string place = $" | rot(0,0,{angle}) | move({N(x)},{N(-z)},{N(bottom)})";
                if (bottom > 0) Add("stairs", B(0, run, -.15, 0, -half, half) + place, Stone);
                for (int i = 1; i < steps; i++)
                    Add("stairs", B(i * run, (i + 1) * run, (i - 1) * rise - .05, i * rise, -half, half) + place, Stone);
                if (last) Add("platform", B(length, end, height - rise - .05, height, -half, half) + place, Oak);
                Add("ceiling", B(begin, end, high - bottom, high - bottom + .1, -half, half) + place, Plaster);
                for (int side = -1; side <= 1; side += 2)
                {
                    double edge = side < 0 ? -half - Wall : half;
                    if (!returning || side > 0)
                        Add("walls", B(begin, end, -.15, high - bottom, edge, edge + Wall) + place, Plaster);
                    if ((rails & (side < 0 ? 1 : 2)) == 0) continue;
                    double lateral = side * (half - inset + .025);
                    double span = Math.Sqrt(length * length + height * height);
                    string bar = $"box({N(span)},0.05,0.05) | rot(0,{N(-Math.Atan(Slope) * 180 / Math.PI)},0)"
                        + $" | move({N(length / 2)},{N(-lateral)},{N(height / 2 + railHeight - .025)})";
                    Add("rail", bar + place, Rail);
                    int posts = (int)Math.Ceiling(length / .85);
                    for (int i = 0; i <= posts; i++)
                    {
                        double u = .025 + (length - .05) * i / posts;
                        Add("post", B(u - .018, u + .018, Math.Floor(u / run) * rise, u * Slope + railHeight - .025,
                            lateral - .018, lateral + .018) + place, Steel);
                    }
                }
            }
        }

        public (double X, double Z) LoadingPoint(Box bounds) => shape == StairShape.Return
            ? (Start.X, Math.Max(Start.Z, .04 - half - bounds.Z0)) : Start;

        // 계단코를 잇는 경사면. 두 평행 구간 사이의 분리벽 안에서만 두 높이를 보간한다.
        public double Ground(double x, double z)
        {
            double first = Math.Clamp(x * Slope, 0, height);
            return shape switch
            {
                StairShape.Straight => first + Math.Clamp((x - length - depth) * Slope, 0, height),
                StairShape.Corner => first + Math.Clamp((half - depth - z) * Slope, 0, height),
                StairShape.Return => first + 2 * (height - first) * Math.Clamp((-half - z) / Divider, 0, 1),
                _ => first
            };
        }

        public double HeightChange(double xMin, double zMin, double zMax, double dx, double dz)
        {
            if (shape == StairShape.Corner) return Slope * (dx + dz);
            if (shape == StairShape.Return && zMin - dz < -half && zMax + dz > -half - Divider)
                return Slope * dx + 2 * Math.Clamp((length - xMin + dx) * Slope, 0, height) * Math.Min(1, dz / Divider);
            return Slope * dx;
        }

        // 되돌림 계단의 맞은편 지점은 분리벽 너머이므로 계단참을 거쳐야 한다.
        public double Detour(double x, double z, double tx, double tz) =>
            shape == StairShape.Return && (z + half + Divider / 2) * (tz + half + Divider / 2) < 0
                ? 2 * Math.Max(0, length - Math.Max(x, tx)) : 0;
    }
}
