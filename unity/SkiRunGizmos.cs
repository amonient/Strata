using System;
using System.Collections.Generic;
using UnityEngine;
using UnityEngine.Rendering;

/// Draws a Strata "Save ski, forest and water data" file on the terrain it belongs to:
/// ski runs, lift hubs, the areas where forests may grow, rivers and lakes.
[ExecuteAlways]
[RequireComponent(typeof(Terrain))]
public class SkiRunGizmos : MonoBehaviour
{
    [Serializable] class SkiData { public string format; public int version; public Size terrain; public Hub[] hubs; public Run[] runs; public Forest forest; public Water water; }
    [Serializable] class Size { public float width, length, height; }
    [Serializable] class Hub { public string id, kind; public Vector3 position; }
    [Serializable] class Run { public string id, difficulty, topHubId, bottomHubId; public float length, drop; public Point[] points; }
    [Serializable] class Point { public float x, y, z, width; public Vector3 Position => new Vector3(x, y, z); }

    // Square cells from the terrain's south-west corner, eastwards and then north.
    // "runs" holds the lengths of alternating open and forest stretches, open first.
    [Serializable] class Forest { public float cellSize; public int columns, rows; public int[] runs; }

    // Cells are in the same order. "runs" holds the lengths of stretches of equal cells and
    // "kinds" what they are: 0 land, -1 sea, else the lake's place in "lakes" counted from 1.
    // Where the shore crosses a cell, only ground below the lake's level is under water.
    [Serializable] class Water { public River[] rivers; public Lake[] lakes; public bool hasSea; public float seaLevel, cellSize; public int columns, rows; public int[] runs, kinds; }
    [Serializable] class River { public string id, endId; public Point[] points; }
    [Serializable] class Lake { public string id; public float level, area; }

    [SerializeField] TextAsset skiData;
    [SerializeField, Tooltip("Metres the lines float above the piste, so the terrain does not hide them.")]
    float lift = 0.5f;

    [Header("Show")]
    [SerializeField] bool showRuns = true;
    [SerializeField] bool showForests = true;
    [SerializeField, Tooltip("See-through layer over every forest area.")]
    bool forestFill = true;
    [SerializeField, Tooltip("Line around every forest area.")]
    bool forestOutline = true;
    [SerializeField, Tooltip("The outline always uses this color without transparency.")]
    Color forestColor = new Color(0.05f, 0.45f, 0.15f, 0.45f);
    [SerializeField, Min(0), Tooltip("Metres the forest layer floats above the ground. Raise it if the ground shows through.")]
    float forestLift = 3f;

    [SerializeField, Tooltip("Rivers, lakes and the sea around an island.")]
    bool showWater = true;
    [SerializeField]
    Color waterColor = new Color(0.25f, 0.7f, 0.78f, 0.75f);

    SkiData data;
    TextAsset loaded;

    bool[] forestCells;     // null when the file has no forests
    int forestCount;
    TerrainData forestTerrain;
    Mesh forestMesh;        // heights are relative to the terrain
    Vector3[] forestLines;

    int[] waterCells;       // null when the file has no water
    Bounds[] riverBounds;
    Mesh waterMesh;         // heights are relative to the terrain

    const float WaterLift = 0.2f;

    bool Load()
    {
        if (skiData == null) return false;
        if (loaded == skiData && data != null) return true;
        var parsed = Parse(skiData.text);
        if (parsed == null)
        {
            Debug.LogError($"{skiData.name} is not a version 1 Strata ski data file.", this);
            skiData = null;
            return false;
        }
        data = parsed;
        loaded = skiData;
        forestCells = UnpackForest(data.forest);
        forestCount = 0;
        if (forestCells != null)
            foreach (bool cell in forestCells) if (cell) forestCount++;
        ClearForestShapes();
        waterCells = UnpackWater(data.water);
        riverBounds = waterCells == null ? null : Array.ConvertAll(data.water.rivers, FindBounds);
        ClearWaterShapes();
        return true;
    }

    /// Null if it is not a version 1 file.
    static SkiData Parse(string json)
    {
        SkiData file = null;
        try { file = JsonUtility.FromJson<SkiData>(json); }
        catch (ArgumentException) { } // not JSON
        return file != null && file.format == "strata-ski-data" && file.version == 1 ? file : null;
    }

    static int[] UnpackWater(Water water)
    {
        // Files without water leave these fields empty.
        if (water == null || water.runs == null || water.kinds == null || water.columns <= 0 || water.rows <= 0) return null;
        var cells = new int[water.columns * water.rows];
        int cell = 0;
        for (int i = 0; i < water.runs.Length; i++)
            for (int end = Mathf.Min(cells.Length, cell + water.runs[i]); cell < end; cell++)
                cells[cell] = water.kinds[i];
        return cells;
    }

    static Bounds FindBounds(River river)
    {
        var bounds = new Bounds(river.points[0].Position, Vector3.zero);
        foreach (var point in river.points)
            bounds.Encapsulate(new Bounds(point.Position, Vector3.one * point.width));
        return bounds;
    }

    static bool[] UnpackForest(Forest forest)
    {
        // Files without forests leave these fields empty.
        if (forest == null || forest.runs == null || forest.columns <= 0 || forest.rows <= 0) return null;
        var cells = new bool[forest.columns * forest.rows];
        int cell = 0;
        for (int i = 0; i < forest.runs.Length; i++)
            for (int end = Mathf.Min(cells.Length, cell + forest.runs[i]); cell < end; cell++)
                cells[cell] = i % 2 == 1;
        return cells;
    }

    /// Whether forest may grow at a position in the world. Its height does not matter.
    public bool IsForest(Vector3 worldPosition)
    {
        Vector3 local = worldPosition - transform.position;
        return IsForestAt(local.x, local.z);
    }

    /// The same for a place on the terrain: metres east and north of its south-west corner.
    public bool IsForestAt(float x, float z) =>
        Load() && forestCells != null &&
        IsForestCell(Mathf.FloorToInt(x / data.forest.cellSize), Mathf.FloorToInt(z / data.forest.cellSize));

    /// Whether a file that can be read is chosen.
    public bool HasData => Load();

    /// Width of the terrain in metres that the file belongs to, or 0 without a file.
    public float TerrainWidth => Load() ? data.terrain.width : 0;

    /// Look at the file again the next time, as a new version of it does not look different.
    public void ReadAgain() => loaded = null;

    /// Square metres of forest in the text of a data file, or -1 if it cannot be read.
    public static float FindForestArea(string json)
    {
        var file = Parse(json);
        if (file == null) return -1;
        if (file.forest == null || file.forest.runs == null) return 0;
        long cells = 0;
        for (int i = 1; i < file.forest.runs.Length; i += 2) cells += file.forest.runs[i];
        return cells * file.forest.cellSize * file.forest.cellSize;
    }

    /// Square metres of the terrain where forest may grow.
    public float ForestArea => Load() && forestCells != null ? forestCount * data.forest.cellSize * data.forest.cellSize : 0;

    /// Whether a position in the world is in a river, a lake or the sea. Its height does not matter.
    public bool IsWater(Vector3 worldPosition)
    {
        if (!Load() || waterCells == null) return false;
        var water = data.water;
        Vector3 local = worldPosition - transform.position;
        int column = Mathf.FloorToInt(local.x / water.cellSize), row = Mathf.FloorToInt(local.z / water.cellSize);
        if (column < 0 || row < 0 || column >= water.columns || row >= water.rows) return false;
        int kind = waterCells[row * water.columns + column];
        if (kind < 0) return true;
        if (kind > 0 && GetComponent<Terrain>().SampleHeight(worldPosition) < water.lakes[kind - 1].level) return true;
        for (int r = 0; r < water.rivers.Length; r++)
        {
            Bounds bounds = riverBounds[r];
            if (local.x < bounds.min.x || local.x > bounds.max.x || local.z < bounds.min.z || local.z > bounds.max.z) continue;
            var points = water.rivers[r].points;
            for (int i = 1; i < points.Length; i++)
            {
                var a = new Vector2(points[i - 1].x, points[i - 1].z);
                var along = new Vector2(points[i].x, points[i].z) - a;
                var offset = new Vector2(local.x, local.z) - a;
                float t = Mathf.Clamp01(Vector2.Dot(offset, along) / Mathf.Max(along.sqrMagnitude, 1e-6f));
                if ((offset - along * t).magnitude <= Mathf.Lerp(points[i - 1].width, points[i].width, t) / 2) return true;
            }
        }
        return false;
    }

    void BuildWaterShapes()
    {
        ClearWaterShapes();
        var water = data.water;
        var vertices = new List<Vector3>();
        var triangles = new List<int>();

        // Corners in clockwise order as seen from above.
        void Quad(Vector3 a, Vector3 b, Vector3 c, Vector3 d)
        {
            int first = vertices.Count;
            vertices.Add(a); vertices.Add(b); vertices.Add(c); vertices.Add(d);
            triangles.Add(first); triangles.Add(first + 1); triangles.Add(first + 2);
            triangles.Add(first); triangles.Add(first + 2); triangles.Add(first + 3);
        }

        // Lakes and the sea are flat, so one quad covers a whole stretch of a row.
        for (int row = 0; row < water.rows; row++)
            for (int column = 0; column < water.columns;)
            {
                int kind = waterCells[row * water.columns + column];
                int end = column + 1;
                while (end < water.columns && waterCells[row * water.columns + end] == kind) end++;
                if (kind != 0)
                {
                    float level = kind < 0 ? water.seaLevel : water.lakes[kind - 1].level;
                    float west = column * water.cellSize, east = end * water.cellSize;
                    float south = row * water.cellSize, north = south + water.cellSize;
                    Quad(new Vector3(west, level, south), new Vector3(west, level, north), new Vector3(east, level, north), new Vector3(east, level, south));
                }
                column = end;
            }

        foreach (var river in water.rivers)
            for (int i = 1; i < river.points.Length; i++)
            {
                Point a = river.points[i - 1], b = river.points[i];
                Vector3 along = b.Position - a.Position;
                Vector3 side = new Vector3(along.z, 0, -along.x).normalized / 2; // to the right
                Quad(a.Position - side * a.width, b.Position - side * b.width, b.Position + side * b.width, a.Position + side * a.width);
            }

        waterMesh = new Mesh { name = "Water", hideFlags = HideFlags.HideAndDontSave, indexFormat = IndexFormat.UInt32 };
        waterMesh.SetVertices(vertices);
        waterMesh.SetTriangles(triangles, 0);
        waterMesh.RecalculateNormals();
    }

    void ClearWaterShapes()
    {
        if (waterMesh != null) DestroyImmediate(waterMesh);
        waterMesh = null;
    }

    bool IsForestCell(int column, int row) =>
        column >= 0 && row >= 0 && column < data.forest.columns && row < data.forest.rows &&
        forestCells[row * data.forest.columns + column];

    void BuildForestShapes(Terrain terrain)
    {
        ClearForestShapes();
        forestTerrain = terrain.terrainData;
        int columns = data.forest.columns, rows = data.forest.rows;
        float size = data.forest.cellSize;

        var corners = new int[(columns + 1) * (rows + 1)]; // vertex number + 1, or 0 when unused
        var vertices = new List<Vector3>();
        var triangles = new List<int>();
        var lines = new List<Vector3>();

        int Corner(int column, int row)
        {
            int corner = row * (columns + 1) + column;
            if (corners[corner] == 0)
            {
                var position = new Vector3(column * size, 0, row * size);
                position.y = terrain.SampleHeight(transform.position + position);
                vertices.Add(position);
                corners[corner] = vertices.Count;
            }
            return corners[corner] - 1;
        }

        for (int row = 0; row < rows; row++)
            for (int column = 0; column < columns; column++)
            {
                if (!IsForestCell(column, row)) continue;
                int southWest = Corner(column, row), southEast = Corner(column + 1, row);
                int northWest = Corner(column, row + 1), northEast = Corner(column + 1, row + 1);
                triangles.Add(southWest); triangles.Add(northWest); triangles.Add(northEast);
                triangles.Add(southWest); triangles.Add(northEast); triangles.Add(southEast);
                void Border(int nextColumn, int nextRow, int from, int to)
                {
                    if (IsForestCell(nextColumn, nextRow)) return;
                    lines.Add(vertices[from]);
                    lines.Add(vertices[to]);
                }
                Border(column, row - 1, southWest, southEast);
                Border(column, row + 1, northWest, northEast);
                Border(column - 1, row, southWest, northWest);
                Border(column + 1, row, southEast, northEast);
            }

        // Large terrains need more than the 65,535 vertices of a 16-bit mesh.
        forestMesh = new Mesh { name = "Forest areas", hideFlags = HideFlags.HideAndDontSave, indexFormat = IndexFormat.UInt32 };
        forestMesh.SetVertices(vertices);
        forestMesh.SetTriangles(triangles, 0);
        forestMesh.RecalculateNormals();
        forestLines = lines.ToArray();
    }

    void ClearForestShapes()
    {
        if (forestMesh != null) DestroyImmediate(forestMesh);
        forestMesh = null;
        forestLines = null;
        forestTerrain = null;
    }

    // A new version of the same file does not look different, so read it again after any change.
    void OnValidate() => ReadAgain();

    void OnDisable()
    {
        ClearForestShapes();
        ClearWaterShapes();
    }

    // Unity calls this on the terrain's own object, so the layer follows new heights.
    void OnTerrainChanged(TerrainChangedFlags flags)
    {
        if ((flags & (TerrainChangedFlags.Heightmap | TerrainChangedFlags.HeightmapResolution)) != 0) ClearForestShapes();
    }

    void OnDrawGizmos()
    {
        if (!Load()) return;
        if (showForests && isActiveAndEnabled) DrawForests();
        if (showWater && isActiveAndEnabled) DrawWater();
        if (showRuns) DrawRuns();
        Gizmos.matrix = Matrix4x4.identity;
    }

    void DrawForests()
    {
        var terrain = GetComponent<Terrain>();
        if (forestCells == null || terrain.terrainData == null) return;
        if (forestMesh == null || forestTerrain != terrain.terrainData) BuildForestShapes(terrain);
        if (forestLines.Length == 0) return;

        Gizmos.matrix = Matrix4x4.Translate(transform.position + Vector3.up * forestLift);
        if (forestOutline)
        {
            Gizmos.color = new Color(forestColor.r, forestColor.g, forestColor.b);
            Gizmos.DrawLineList(forestLines);
        }
        if (forestFill)
        {
            Gizmos.color = forestColor;
            Gizmos.DrawMesh(forestMesh);
        }
    }

    void DrawWater()
    {
        if (waterCells == null) return;
        if (waterMesh == null) BuildWaterShapes();
        if (waterMesh.vertexCount == 0) return;
        Gizmos.matrix = Matrix4x4.Translate(transform.position + Vector3.up * WaterLift);
        Gizmos.color = waterColor;
        Gizmos.DrawMesh(waterMesh);
        // Lines keep narrow rivers visible from far away.
        Gizmos.color = new Color(waterColor.r, waterColor.g, waterColor.b);
        foreach (var river in data.water.rivers)
            for (int i = 1; i < river.points.Length; i++)
                Gizmos.DrawLine(river.points[i - 1].Position, river.points[i].Position);
    }

    void DrawRuns()
    {
        // Points are relative to the terrain's south-west corner, which is its position.
        Gizmos.matrix = Matrix4x4.Translate(transform.position + Vector3.up * lift);
        foreach (var run in data.runs)
        {
            Gizmos.color = run.difficulty == "easy" ? Color.green : run.difficulty == "hard" ? Color.red : Color.blue;
            for (int i = 1; i < run.points.Length; i++)
            {
                Point a = run.points[i - 1], b = run.points[i];
                Vector3 along = b.Position - a.Position;
                Vector3 side = new Vector3(along.z, 0, -along.x).normalized / 2;
                Gizmos.DrawLine(a.Position, b.Position);
                Gizmos.DrawLine(a.Position + side * a.width, b.Position + side * b.width);
                Gizmos.DrawLine(a.Position - side * a.width, b.Position - side * b.width);
            }
        }
        foreach (var hub in data.hubs)
        {
            Gizmos.color = hub.kind == "top" ? Color.yellow : Color.cyan;
            Gizmos.DrawSphere(hub.position, 15);
        }
    }

    [ContextMenu("Check Heights")]
    void CheckHeights()
    {
        if (!Load()) return;
        var terrain = GetComponent<Terrain>();
        var expected = new Vector3(data.terrain.width, data.terrain.height, data.terrain.length);
        if (terrain.terrainData.size != expected)
            Debug.LogWarning($"Terrain size is {terrain.terrainData.size}, but the ski data needs {expected}.", this);
        float worst = 0;
        foreach (var run in data.runs)
            foreach (var point in run.points)
                worst = Mathf.Max(worst, Mathf.Abs(terrain.SampleHeight(transform.position + point.Position) - point.y));
        Debug.Log($"{data.runs.Length} runs, {data.hubs.Length} hubs. Largest height difference: {worst:F2} m.", this);
        CheckForests(terrain.terrainData);
    }

    void CheckForests(TerrainData terrain)
    {
        if (forestCells == null)
        {
            Debug.Log("This file has no forest areas.", this);
            return;
        }
        int last = terrain.heightmapResolution - 1;
        float[,] heights = terrain.GetHeights(0, 0, last + 1, last + 1);
        float stepX = terrain.size.x / last, stepZ = terrain.size.z / last;
        float steepest = 0;
        for (int z = 0; z < last; z++)
            for (int x = 0; x < last; x++)
            {
                int column = Mathf.FloorToInt((x + 0.5f) * stepX / data.forest.cellSize);
                int row = Mathf.FloorToInt((z + 0.5f) * stepZ / data.forest.cellSize);
                if (!IsForestCell(column, row)) continue;
                float southWest = heights[z, x], southEast = heights[z, x + 1];
                float northWest = heights[z + 1, x], northEast = heights[z + 1, x + 1];
                float east = Mathf.Max(Mathf.Abs(southEast - southWest), Mathf.Abs(northEast - northWest)) * terrain.size.y / stepX;
                float north = Mathf.Max(Mathf.Abs(northWest - southWest), Mathf.Abs(northEast - southEast)) * terrain.size.y / stepZ;
                steepest = Mathf.Max(steepest, east * east + north * north);
            }
        Debug.Log($"Forests may cover {100f * forestCount / forestCells.Length:F0}% of the terrain. Steepest ground in them: {Mathf.Atan(Mathf.Sqrt(steepest)) * Mathf.Rad2Deg:F1} degrees.", this);
    }
}
