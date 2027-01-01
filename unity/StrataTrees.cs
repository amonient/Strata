using System;
using System.Collections.Generic;
using System.Linq;
using UnityEngine;
#if UNITY_EDITOR
using UnityEditor;
#endif

[Serializable]
public class StrataTreeKind
{
    public GameObject prefab;
    [Range(1, 10), Tooltip("Compared with the other trees in the list.")]
    public int howCommon = 1;
}

[Serializable]
public class StrataTreeSettings
{
    public List<StrataTreeKind> kinds = new List<StrataTreeKind>();
    [Range(3, 30), Tooltip("Typical distance between trees in metres. No two are closer than half of it.")]
    public float spacing = 8;
    [Range(50, 200), Tooltip("Size of the smallest trees in percent of the prefab.")]
    public int smallest = 80;
    [Range(50, 200), Tooltip("Size of the largest trees in percent of the prefab.")]
    public int largest = 120;

    public StrataTreeSettings Copy() => new StrataTreeSettings
    {
        kinds = kinds.Select(kind => new StrataTreeKind { prefab = kind.prefab, howCommon = Mathf.Clamp(kind.howCommon, 1, 10) }).ToList(),
        spacing = Mathf.Clamp(spacing, 3, 30),
        smallest = Mathf.Clamp(Mathf.Min(smallest, largest), 50, 200),
        largest = Mathf.Clamp(Mathf.Max(smallest, largest), 50, 200),
    };

    /// Why trees cannot be planted with these settings, or null.
    public string FindProblem()
    {
        if (kinds.Count == 0) return "Add a tree prefab to the list first.";
        for (int i = 0; i < kinds.Count; i++)
        {
            if (kinds[i].prefab == null) return $"Tree {i + 1} in the list has no prefab. Choose one or remove it.";
            if (kinds[i].prefab.scene.IsValid()) return $"{kinds[i].prefab.name} is an object in the scene. Choose a prefab from the project.";
        }
        return null;
    }

    /// What will not work as expected with the chosen prefabs.
    public List<string> FindWarnings()
    {
        var warnings = new List<string>();
        foreach (var prefab in kinds.Select(kind => kind.prefab).Where(prefab => prefab != null).Distinct())
        {
            if (prefab.GetComponentInChildren<Collider>(true) == null)
                warnings.Add($"{prefab.name} has no collider, so things pass through it.");
            if (prefab.GetComponent<LODGroup>() != null) continue;
            warnings.Add(prefab.GetComponent<MeshRenderer>() != null
                ? $"{prefab.name} has no LOD Group, so all of these trees face the same way."
                : $"{prefab.name} will not show. Add an LOD Group to it, or put its mesh on the top object.");
        }
        return warnings;
    }
}

/// Plants trees in the forest areas of the Strata data file that Ski Run Gizmos reads, as Unity
/// terrain trees. They replace earlier trees of the same kinds; other kinds stay.
[RequireComponent(typeof(Terrain), typeof(SkiRunGizmos))]
public class StrataTrees : MonoBehaviour
{
    [SerializeField] StrataTreeSettings settings = new StrataTreeSettings();
    // Kinds from the last planting, so that one taken off the list goes the next time.
    [SerializeField, HideInInspector] List<GameObject> planted = new List<GameObject>();

    /// Trees that one terrain may get.
    public const int MostTrees = 4000000;

    // Width of a square of the grid, in spacings. Together with the trees that are left out for
    // being too close, this makes one tree per spacing squared.
    const double SquareWidth = 0.9;

    // What each random number of a square is for. Changing these, Hash or the grid moves every
    // tree in every project.
    const uint East = 1, North = 2, Rank = 3, Kind = 4, Size = 5, Turn = 6;

    public StrataTreeSettings Settings
    {
        get => settings.Copy();
        set => settings = value.Copy();
    }

    /// How many trees the last planting gave.
    public int Planted { get; private set; }

    /// About how many trees planting would give.
    public int Estimate() => Estimate(GetComponent<SkiRunGizmos>().ForestArea, settings);

    /// The same for a number of square metres of forest.
    public static int Estimate(float forestArea, StrataTreeSettings settings)
    {
        float spacing = Mathf.Clamp(settings.spacing, 3, 30);
        return Mathf.RoundToInt(forestArea / (spacing * spacing));
    }

    /// Whether the terrain has trees that planting with these settings would replace.
    public bool HasPlantedKinds(StrataTreeSettings next) =>
        HasTrees(GetComponent<Terrain>().terrainData, next.kinds.Select(kind => kind.prefab).Concat(planted));

    /// Whether a terrain has trees made from any of the prefabs.
    public static bool HasTrees(TerrainData terrain, IEnumerable<GameObject> prefabs)
    {
        if (terrain == null) return false;
        var wanted = new HashSet<GameObject>(prefabs.Where(prefab => prefab != null));
        var prototypes = terrain.treePrototypes.Select(prototype => prototype.prefab != null && wanted.Contains(prototype.prefab)).ToArray();
        return prototypes.Contains(true) && terrain.treeInstances.Any(tree => prototypes[tree.prototypeIndex]);
    }

    string FindProblem()
    {
        string problem = settings.FindProblem();
        if (problem != null) return problem;
        if (GetComponent<Terrain>().terrainData == null) return $"{name} has no terrain data.";
        if (!GetComponent<SkiRunGizmos>().HasData)
            return $"{name} has no data file. In Ski Run Gizmos, choose the .json file that Strata saved with the terrain.";
        return FindTooMany(name, Estimate());
    }

    /// A message if a terrain would get more trees than the limit, or null.
    public static string FindTooMany(string terrain, int estimate) => estimate <= MostTrees ? null
        : $"{terrain} would get about {Count(estimate)} trees, and the limit is {Count(MostTrees)}. Choose a larger spacing.";

    /// Plant the trees. Returns false and changes nothing if something is missing.
    public bool Plant(out string message)
    {
        GetComponent<SkiRunGizmos>().ReadAgain();
        message = FindProblem();
        if (message != null) return false;
        Replace();
        message = GetComponent<SkiRunGizmos>().ForestArea > 0
            ? $"Planted {Count(Planted)} trees."
            : $"{name} has no forest areas, so it has no trees from Strata.";
        return true;
    }

    /// Plant without checking anything. A terrain without a data file counts as one without forests.
    public void Replace()
    {
        GetComponent<SkiRunGizmos>().ReadAgain();
        var next = settings.Copy();
        var terrain = GetComponent<Terrain>().terrainData;
        var trees = Scatter(next, terrain.size);
        int count = Planted = trees.Count;

        // The same prefab may be in the list twice.
        var prefabs = next.kinds.Select(kind => kind.prefab).Distinct().ToList();
        var replaced = new HashSet<GameObject>(prefabs.Concat(planted.Where(prefab => prefab != null)));
        bool IsOurs(TreePrototype prototype) => prototype.prefab != null && replaced.Contains(prototype.prefab);

        // Other kinds keep their trees, and kinds that are planted again keep their settings.
        var before = terrain.treePrototypes;
        var prototypes = new List<TreePrototype>();
        var places = new int[before.Length];
        for (int i = 0; i < before.Length; i++)
        {
            places[i] = IsOurs(before[i]) ? -1 : prototypes.Count;
            if (places[i] >= 0) prototypes.Add(before[i]);
        }
        int first = prototypes.Count;
        if (count > 0)
            prototypes.AddRange(prefabs.Select(prefab => before.FirstOrDefault(prototype => prototype.prefab == prefab) ?? new TreePrototype { prefab = prefab }));
        for (int i = 0; i < count; i++)
        {
            var tree = trees[i];
            tree.prototypeIndex = first + prefabs.IndexOf(next.kinds[tree.prototypeIndex].prefab);
            trees[i] = tree;
        }
        foreach (var tree in terrain.treeInstances)
        {
            if (places[tree.prototypeIndex] < 0) continue;
            var kept = tree;
            kept.prototypeIndex = places[tree.prototypeIndex];
            trees.Add(kept);
        }

        // Without trees first, as the old ones have the old numbers.
        terrain.treeInstances = new TreeInstance[0];
        terrain.treePrototypes = prototypes.ToArray();
        terrain.RefreshPrototypes();
        terrain.SetTreeInstances(trees.ToArray(), true);
        planted = prefabs;
#if UNITY_EDITOR
        EditorUtility.SetDirty(terrain);
        EditorUtility.SetDirty(this);
#endif
    }

    /// Trees in the forest areas; prototypeIndex is the place in the list of kinds.
    List<TreeInstance> Scatter(StrataTreeSettings by, Vector3 size)
    {
        var trees = new List<TreeInstance>();
        var forest = GetComponent<SkiRunGizmos>();
        if (forest.ForestArea <= 0) return trees;
        int shares = by.kinds.Sum(kind => kind.howCommon);

        // One endless grid runs through all terrains of a set, so trees keep their distance across
        // the edge between two. Positions count from the parent, which may be anywhere.
        double width = by.spacing * SquareWidth, closest = by.spacing / 2.0;
        double west = transform.localPosition.x, south = transform.localPosition.z;
        int firstColumn = (int)Math.Floor(west / width), lastColumn = (int)Math.Floor((west + size.x) / width);
        int firstRow = (int)Math.Floor(south / width), lastRow = (int)Math.Floor((south + size.z) / width);
        for (int row = firstRow; row <= lastRow; row++)
            for (int column = firstColumn; column <= lastColumn; column++)
            {
                // Tested as Unity stores it, a share of the terrain's size.
                float x = (float)(((column + Share(column, row, East)) * width - west) / size.x);
                float z = (float)(((row + Share(column, row, North)) * width - south) / size.z);
                if (x < 0 || z < 0 || x >= 1 || z >= 1 || !forest.IsForestAt(x * size.x, z * size.z)) continue;
                if (IsTooClose(column, row, closest / width)) continue;
                float scale = Mathf.Lerp(by.smallest, by.largest, (float)Share(column, row, Size)) / 100;
                trees.Add(new TreeInstance
                {
                    position = new Vector3(x, 0, z),
                    prototypeIndex = ChooseKind(by.kinds, (int)(Share(column, row, Kind) * shares)),
                    widthScale = scale,
                    heightScale = scale,
                    rotation = (float)(Share(column, row, Turn) * 2 * Math.PI),
                    color = Color.white,
                    lightmapColor = Color.white,
                });
            }
        return trees;
    }

    /// Of two trees that are too close, the one with the lower rank goes. This must not depend on
    /// forests or on the terrain, as both sides of an edge have to decide alike.
    static bool IsTooClose(int column, int row, double closest)
    {
        double x = Share(column, row, East), z = Share(column, row, North);
        uint rank = Hash(column, row, Rank);
        for (int down = -1; down <= 1; down++)
            for (int along = -1; along <= 1; along++)
            {
                if (down == 0 && along == 0) continue;
                double east = along + Share(column + along, row + down, East) - x;
                double north = down + Share(column + along, row + down, North) - z;
                if (east * east + north * north >= closest * closest) continue;
                uint other = Hash(column + along, row + down, Rank);
                if (other > rank || other == rank && (down < 0 || down == 0 && along < 0)) return true;
            }
        return false;
    }

    static int ChooseKind(List<StrataTreeKind> kinds, int share)
    {
        int kind = 0;
        while (share >= kinds[kind].howCommon) share -= kinds[kind++].howCommon;
        return kind;
    }

    /// A random number from 0 up to, but not including, 1. Always the same for the same square.
    static double Share(int column, int row, uint use) => Hash(column, row, use) / 4294967296.0;

    static uint Hash(int column, int row, uint use)
    {
        unchecked
        {
            uint hash = (uint)column * 0x27d4eb2d ^ (uint)row * 0x165667b1 ^ use * 0x9e3779b1;
            hash = (hash ^ hash >> 15) * 0x85ebca6b;
            hash = (hash ^ hash >> 13) * 0xc2b2ae35;
            return hash ^ hash >> 16;
        }
    }

    public static string Count(int number) => number.ToString("N0", System.Globalization.CultureInfo.InvariantCulture);

#if UNITY_EDITOR
    public const string ReplaceQuestion = "This replaces all trees of these kinds on the terrain, also those placed by hand, and cannot be undone.";

    /// Fields and warnings, also for the import window.
    public static void DrawSettings(SerializedProperty property, StrataTreeSettings current)
    {
        var kinds = property.FindPropertyRelative(nameof(StrataTreeSettings.kinds));
        if (kinds.arraySize == 0) kinds.isExpanded = true;
        EditorGUILayout.PropertyField(kinds, new GUIContent("Prefabs"), true);
        for (int i = 0; i < kinds.arraySize; i++)
        {
            // Unity starts the first one of a list at 0.
            var howCommon = kinds.GetArrayElementAtIndex(i).FindPropertyRelative(nameof(StrataTreeKind.howCommon));
            if (howCommon.intValue < 1) howCommon.intValue = 1;
        }
        EditorGUILayout.PropertyField(property.FindPropertyRelative(nameof(StrataTreeSettings.spacing)), new GUIContent("Spacing (m)", "Typical distance between trees. No two are closer than half of it."));
        EditorGUILayout.PropertyField(property.FindPropertyRelative(nameof(StrataTreeSettings.smallest)), new GUIContent("Smallest (%)", "Size of the smallest trees compared with the prefab."));
        EditorGUILayout.PropertyField(property.FindPropertyRelative(nameof(StrataTreeSettings.largest)), new GUIContent("Largest (%)", "Size of the largest trees compared with the prefab."));
        foreach (string warning in current.FindWarnings()) EditorGUILayout.HelpBox(warning, MessageType.Warning);
    }

    [CustomEditor(typeof(StrataTrees))]
    class StrataTreesEditor : Editor
    {
        string message;
        MessageType messageType;

        public override void OnInspectorGUI()
        {
            var trees = (StrataTrees)target;
            serializedObject.Update();
            DrawSettings(serializedObject.FindProperty(nameof(settings)), trees.settings);
            serializedObject.ApplyModifiedProperties();
            EditorGUILayout.LabelField($"About {Count(trees.Estimate())} trees");
            if (GUILayout.Button("Plant trees") &&
                (!trees.HasPlantedKinds(trees.settings) || EditorUtility.DisplayDialog("Plant trees", ReplaceQuestion, "Replace trees", "Cancel")))
                messageType = trees.Plant(out message) ? MessageType.Info : MessageType.Error;
            if (!string.IsNullOrEmpty(message)) EditorGUILayout.HelpBox(message, messageType);
        }
    }
#endif
}
