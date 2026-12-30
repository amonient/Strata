using System;
using System.Collections.Generic;
using UnityEngine;
using UnityEngine.Rendering;

/// Draws a Strata "Export Ski & Forest Data" file on the terrain it belongs to:
/// ski runs, lift hubs and the areas where forests may grow.
[ExecuteAlways]
[RequireComponent(typeof(Terrain))]
public class SkiRunGizmos : MonoBehaviour
{
    [Serializable] class SkiData { public string format; public int version; public Size terrain; public Hub[] hubs; public Run[] runs; public Forest forest; }
    [Serializable] class Size { public float width, length, height; }
    [Serializable] class Hub { public string id, kind; public Vector3 position; }
    [Serializable] class Run { public string id, difficulty, topHubId, bottomHubId; public float length, drop; public Point[] points; }
    [Serializable] class Point { public float x, y, z, width; public Vector3 Position => new Vector3(x, y, z); }

    // Square cells from the terrain's south-west corner, eastwards and then north.
    // "runs" holds the lengths of alternating open and forest stretches, open first.
    [Serializable] class Forest { public float cellSize; public int columns, rows; public int[] runs; }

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

    SkiData data;
    TextAsset loaded;

    bool[] forestCells;     // null when the file has no forests
    TerrainData forestTerrain;
    Mesh forestMesh;        // heights are relative to the terrain
    Vector3[] forestLines;

    bool Load()
    {
        if (skiData == null) return false;
        if (loaded == skiData && data != null) return true;
        var parsed = JsonUtility.FromJson<SkiData>(skiData.text);
        if (parsed == null || parsed.format != "strata-ski-data" || parsed.version != 1)
        {
            Debug.LogError($"{skiData.name} is not a version 1 Strata ski data file.", this);
            skiData = null;
            return false;
        }
        data = parsed;
        loaded = skiData;
        forestCells = UnpackForest(data.forest);
        ClearForestShapes();
        return true;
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
        if (!Load() || forestCells == null) return false;
        Vector3 local = worldPosition - transform.position;
        return IsForestCell(Mathf.FloorToInt(local.x / data.forest.cellSize), Mathf.FloorToInt(local.z / data.forest.cellSize));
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

    void OnDisable() => ClearForestShapes();

    // Unity calls this on the terrain's own object, so the layer follows new heights.
    void OnTerrainChanged(TerrainChangedFlags flags)
    {
        if ((flags & (TerrainChangedFlags.Heightmap | TerrainChangedFlags.HeightmapResolution)) != 0) ClearForestShapes();
    }

    void OnDrawGizmos()
    {
        if (!Load()) return;
        if (showForests && isActiveAndEnabled) DrawForests();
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
        int count = 0;
        foreach (bool cell in forestCells) if (cell) count++;
        Debug.Log($"Forests may cover {100f * count / forestCells.Length:F0}% of the terrain. Steepest ground in them: {Mathf.Atan(Mathf.Sqrt(steepest)) * Mathf.Rad2Deg:F1} degrees.", this);
    }
}
