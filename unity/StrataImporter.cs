#if UNITY_EDITOR
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.TerrainUtils;

/// Imports the terrains that Strata's "Save several terrains" puts in a project: creates or updates
/// them, places them side by side, and adds their textures, ski data and trees.
/// Needs SkiRunGizmos.cs, StrataTextures.cs and StrataTrees.cs.
public class StrataImporter : EditorWindow
{
    [Serializable] class TerrainList { public string format; public int version, resolution; public float mapSize, worldHeight; public Listed[] terrains; }
    // x counts terrains to the east and y to the south; names are empty where there is no file.
    [Serializable] class Listed { public int x, y; public string raw, skiData, textures; }

    const string ListName = "strata-terrains";
    const string ParentName = "Strata Terrains";
    const int BlockRows = 64;

    // In the order of the surfaces in a textures file; the names are fields of StrataTextures.
    static readonly string[] Surfaces = { "shore", "piste", "rock", "snow", "scree", "grass" };

    readonly TerrainLayer[] layers = new TerrainLayer[Surfaces.Length];
    [SerializeField] StrataTreeSettings trees = new StrataTreeSettings();
    [SerializeField] bool plantOnImport = true;
    [SerializeField] bool treesRead; // from the scene, or chosen here
    // Forest areas by path, read again only when a file changes.
    readonly Dictionary<string, (DateTime written, float area)> forestAreas = new Dictionary<string, (DateTime, float)>();
    string[] lists = new string[0];
    int chosen;
    TerrainList list;
    string message;
    MessageType messageType;
    Vector2 scroll;

    [MenuItem("Strata/Import terrains")]
    static void Open() => GetWindow<StrataImporter>("Strata terrains").Show();

    void OnEnable() => Refresh();

    // The set may have been saved again in the meantime.
    void OnFocus() => FindSets();

    void Refresh()
    {
        AssetDatabase.Refresh();
        message = null;
        treesRead = trees.kinds.Count > 0;
        FindSets();
    }

    void FindSets()
    {
        string current = chosen < lists.Length ? lists[chosen] : null;
        lists = FindLists();
        chosen = Mathf.Max(0, Array.IndexOf(lists, current));
        ReadChosen();
    }

    static string[] FindLists() => AssetDatabase.FindAssets($"{ListName} t:TextAsset")
        .Select(AssetDatabase.GUIDToAssetPath)
        .Where(path => Path.GetFileName(path) == ListName + ".json")
        .OrderBy(path => path).ToArray();

    void ReadChosen()
    {
        string problem = null;
        list = chosen < lists.Length ? Read(lists[chosen], out problem) : null;
        if (problem != null)
        {
            message = problem;
            messageType = MessageType.Error;
        }
        if (list == null) return;
        // Layers and trees chosen earlier, from the terrains that are there already.
        var terrains = FindInScene(Path.GetDirectoryName(lists[chosen]), list).Values;
        var planted = terrains.Select(terrain => terrain.GetComponent<StrataTrees>()).FirstOrDefault(component => component != null && component.Settings.kinds.Count > 0);
        if (!treesRead && planted != null)
        {
            trees = planted.Settings;
            treesRead = true;
        }
        foreach (var textures in terrains
            .Select(terrain => terrain.GetComponent<StrataTextures>()).Where(component => component != null))
        {
            var fields = new SerializedObject(textures);
            for (int i = 0; i < Surfaces.Length; i++)
                if (layers[i] == null) layers[i] = fields.FindProperty(Surfaces[i]).objectReferenceValue as TerrainLayer;
        }
    }

    void OnGUI()
    {
        scroll = EditorGUILayout.BeginScrollView(scroll);
        if (GUILayout.Button("Look for terrains again")) Refresh();
        if (lists.Length == 0)
            EditorGUILayout.HelpBox("No complete set of terrains found. In Strata, open Export, use Save several terrains, and choose this project's Assets folder.", MessageType.Info);
        else if (lists.Length > 1)
        {
            // A slash would make submenus.
            int next = EditorGUILayout.Popup("Set", chosen, lists.Select(path => path.Replace('/', '\u2215')).ToArray());
            if (next != chosen)
            {
                chosen = next;
                message = null;
                ReadChosen();
            }
        }
        if (list != null)
        {
            EditorGUILayout.LabelField($"{list.terrains.Length} terrains of {list.mapSize} x {list.mapSize} m, {list.worldHeight} m high");
            bool textured = list.terrains.Any(terrain => terrain.textures != "");
            if (textured)
            {
                EditorGUILayout.Space();
                EditorGUILayout.LabelField("Terrain Layers", EditorStyles.boldLabel);
                for (int i = 0; i < Surfaces.Length; i++)
                    layers[i] = (TerrainLayer)EditorGUILayout.ObjectField(ObjectNames.NicifyVariableName(Surfaces[i]), layers[i], typeof(TerrainLayer), false);
            }
            if (trees.kinds.Count > 0 || list.terrains.Any(terrain => terrain.skiData != "")) DrawTrees();
            EditorGUILayout.Space();
            if (GUILayout.Button("Import")) ImportChosen();
        }
        if (!string.IsNullOrEmpty(message)) EditorGUILayout.HelpBox(message, messageType);
        EditorGUILayout.EndScrollView();
    }

    void DrawTrees()
    {
        EditorGUILayout.Space();
        EditorGUILayout.LabelField("Trees", EditorStyles.boldLabel);
        var window = new SerializedObject(this);
        StrataTrees.DrawSettings(window.FindProperty(nameof(trees)), trees);
        if (window.ApplyModifiedProperties()) treesRead = true;
        using (new EditorGUI.DisabledScope(trees.kinds.Count == 0))
        {
            string folder = Path.GetDirectoryName(lists[chosen]);
            float area = list.terrains.Sum(listed => Mathf.Max(0, FindForestArea(folder, listed)));
            EditorGUILayout.LabelField(area > 0 ? $"About {StrataTrees.Count(StrataTrees.Estimate(area, trees))} trees on all terrains" : "These terrains were saved without forest areas.");
            bool plant = EditorGUILayout.Toggle("Plant when importing", plantOnImport && trees.kinds.Count > 0);
            if (trees.kinds.Count > 0) plantOnImport = plant;
            if (GUILayout.Button("Plant trees now")) PlantChosen();
        }
    }

    float FindForestArea(string folder, Listed listed)
    {
        if (listed.skiData == "") return 0;
        string path = $"{folder}/{listed.skiData}";
        var written = File.GetLastWriteTimeUtc(path); // also works without the file
        if (forestAreas.TryGetValue(path, out var known) && known.written == written) return known.area;
        float area = File.Exists(path) ? SkiRunGizmos.FindForestArea(File.ReadAllText(path)) : 0;
        forestAreas[path] = (written, area);
        return area;
    }

    void PlantChosen()
    {
        ReadChosen();
        if (list == null) return;
        string folder = Path.GetDirectoryName(lists[chosen]);
        var terrains = FindInScene(folder, list);
        message = terrains.Count == 0 ? "Import the terrains first."
            : FindTreeProblem(folder, list.terrains.Where(listed => terrains.ContainsKey(listed.raw)).ToArray(), trees);
        messageType = MessageType.Error;
        if (message != null) return;
        var questions = new List<string>();
        var replaced = terrains.Values.SelectMany(terrain => FindReplaced(terrain, terrain.terrainData)).Distinct().ToArray();
        if (replaced.Length > 0) questions.Add(StrataTrees.AskToReplace(replaced));
        var size = new Vector3(list.mapSize, list.worldHeight, list.mapSize);
        if (terrains.Any(pair => GroundDiffers($"{folder}/{pair.Key}", pair.Value.terrainData, list.resolution, size)))
            questions.Add("The ground of some terrains is not the same as in the saved files. If you saved them again in Strata, import them first.");
        if (questions.Count > 0 && !EditorUtility.DisplayDialog("Plant trees", string.Join("\n\n", questions), "Plant trees", "Cancel")) return;
        bool done = PlantTrees(lists[chosen], trees, out message);
        messageType = done ? MessageType.Info : MessageType.Error;
        GUIUtility.ExitGUI();
    }

    /// Names of the kinds of trees that planting would replace. The terrain may not be in the scene.
    List<string> FindReplaced(Terrain terrain, TerrainData data)
    {
        var component = terrain == null ? null : terrain.GetComponent<StrataTrees>();
        return component != null ? component.FindReplaced(trees) : StrataTrees.FindReplaced(data, trees);
    }

    /// Whether the ground is not that of a .raw file, from some of its rows.
    static bool GroundDiffers(string rawPath, TerrainData data, int resolution, Vector3 size)
    {
        if (data.heightmapResolution != resolution || data.size != size) return true;
        var file = new FileInfo(rawPath);
        if (!file.Exists || file.Length != 2L * resolution * resolution) return true;
        int rows = Mathf.Min(resolution, 513); // at most 32 m apart, less than the width of a run
        var bytes = new byte[2 * resolution];
        using (var stream = file.OpenRead())
            for (int i = 0; i < rows; i++)
            {
                int row = (int)((long)i * (resolution - 1) / (rows - 1));
                stream.Position = 2L * resolution * row;
                for (int read = 0; read < bytes.Length;) read += stream.Read(bytes, read, bytes.Length - read);
                float[,] heights = data.GetHeights(0, row, resolution, 1);
                for (int column = 0; column < resolution; column++)
                    // Unity stores heights half as finely as the file.
                    if (Mathf.Abs(heights[0, column] * 65535 - (bytes[2 * column] + 256 * bytes[2 * column + 1])) > 2.5f) return true;
            }
        return false;
    }

    void ImportChosen()
    {
        ReadChosen();
        if (list == null) return;
        bool replaceTextures = true;
        string folder = Path.GetDirectoryName(lists[chosen]);
        bool plants = plantOnImport && trees.kinds.Count > 0;
        message = plants ? FindTreeProblem(folder, list.terrains, trees) : null;
        messageType = MessageType.Error;
        if (message != null) return;
        var updated = list.terrains.Where(listed => HasData(folder, listed)).ToArray();
        if (updated.Length > 0)
        {
            const string question = "Some of these terrains were imported before. Their heights are replaced in every scene that uses them, and this cannot be undone.";
            if (updated.Any(listed => listed.textures != ""))
            {
                int answer = EditorUtility.DisplayDialogComplex("Import terrains",
                    question + "\n\nReplace their textures too? Anything painted by hand is lost.",
                    "Replace textures", "Cancel", "Keep textures");
                if (answer == 1) return;
                replaceTextures = answer == 0;
            }
            else if (!EditorUtility.DisplayDialog("Import terrains", question, "Import", "Cancel")) return;
        }
        if (plants)
        {
            var inScene = FindInScene(folder, list);
            var replaced = updated.SelectMany(listed =>
            {
                inScene.TryGetValue(listed.raw, out var terrain);
                return FindReplaced(terrain, AssetDatabase.LoadAssetAtPath<TerrainData>(AssetPath(folder.Replace('\\', '/'), listed)));
            }).Distinct().ToArray();
            if (replaced.Length > 0 && !EditorUtility.DisplayDialog("Plant trees", StrataTrees.AskToReplace(replaced), "Replace trees", "Cancel")) return;
        }
        bool done = Import(lists[chosen], layers, replaceTextures, plants ? trees : null, out message);
        messageType = done ? MessageType.Info : MessageType.Error;
        GUIUtility.ExitGUI();
    }

    /// Import a set without asking anything. Layers are in the order shore, piste, rock, snow, scree,
    /// grass. With replaceTextures off, terrains imported before keep theirs, in every scene.
    /// Returns false, having changed nothing, if a file or layer is missing. Trees stay as they are.
    public static bool Import(string listPath, TerrainLayer[] layers, bool replaceTextures, out string message) =>
        Import(listPath, layers, replaceTextures, null, out message);

    /// The same, and plant trees. They replace all trees of the same kinds.
    public static bool Import(string listPath, TerrainLayer[] layers, bool replaceTextures, StrataTreeSettings trees, out string message)
    {
        if (EditorApplication.isPlayingOrWillChangePlaymode)
        {
            message = "Leave Play mode first.";
            return false;
        }
        AssetDatabase.Refresh();
        string folder = Path.GetDirectoryName(listPath).Replace('\\', '/');
        var list = Read(listPath, out message);
        if (list == null) return false;
        var existing = FindInScene(folder, list);
        bool Paints(Listed listed) => listed.textures != "" && (replaceTextures || !HasData(folder, listed));
        message = FindProblem(folder, list, layers, Paints) ?? FindTreeProblem(folder, list.terrains, trees);
        if (message != null) return false;

        Transform parent = existing.Values.Select(terrain => terrain.transform.parent).FirstOrDefault(found => found != null);
        if (parent == null) parent = new GameObject(ParentName).transform;
        var unpainted = new List<string>();
        var planting = new Planting();
        int count = 0;
        try
        {
            foreach (var listed in list.terrains)
            {
                if (EditorUtility.DisplayCancelableProgressBar("Import terrains", $"Terrain {count + 1} of {list.terrains.Length}", (float)count / list.terrains.Length)) break;
                existing.TryGetValue(listed.raw, out var terrain);
                if (!ImportOne(folder, list, listed, ref terrain, parent, layers, Paints(listed))) unpainted.Add(listed.raw);
                if (trees != null) planting.Plant(terrain, trees);
                // Now, not with the others at the end: where a deleted terrain is made again, making
                // the next one reads this one back from its still empty file.
                AssetDatabase.SaveAssetIfDirty(AssetDatabase.LoadAssetAtPath<TerrainData>(AssetPath(folder, listed)));
                count++;
            }
        }
        finally
        {
            EditorUtility.ClearProgressBar();
            TerrainUtility.AutoConnect(); // now, not only when the scene is next drawn
            AssetDatabase.SaveAssets();
            EditorSceneManager.MarkSceneDirty(parent.gameObject.scene);
        }

        message = count == list.terrains.Length ? $"Imported {count} terrains." : $"Stopped after {count} of {list.terrains.Length} terrains. Import again to finish.";
        if (unpainted.Count > 0) message += $" The textures of these could not be painted, see the Console: {string.Join(", ", unpainted)}.";
        if (trees != null) message += planting.Message;
        var names = new HashSet<string>(list.terrains.Select(listed => AssetPath(folder, listed)));
        var unlisted = parent.GetComponentsInChildren<Terrain>(true).Where(terrain =>
        {
            string path = AssetDatabase.GetAssetPath(terrain.terrainData);
            return path.StartsWith(folder + "/") && !names.Contains(path);
        }).Select(terrain => terrain.name).ToArray();
        if (unlisted.Length > 0) message += $" No longer in the set, and left as they are: {string.Join(", ", unlisted)}.";
        Debug.Log(message);
        return true;
    }

    /// Plant trees on the terrains of a set in the open scene, without asking anything. They replace
    /// all trees of the same kinds. Returns false, having changed nothing, if something is missing.
    public static bool PlantTrees(string listPath, StrataTreeSettings trees, out string message)
    {
        if (EditorApplication.isPlayingOrWillChangePlaymode)
        {
            message = "Leave Play mode first.";
            return false;
        }
        AssetDatabase.Refresh();
        string folder = Path.GetDirectoryName(listPath).Replace('\\', '/');
        var list = Read(listPath, out message);
        if (list == null) return false;
        var existing = FindInScene(folder, list);
        var there = list.terrains.Where(listed => existing.ContainsKey(listed.raw)).ToArray();
        message = there.Length == 0 ? "Import the terrains first." : FindTreeProblem(folder, there, trees);
        if (message != null) return false;

        var planting = new Planting();
        int count = 0;
        try
        {
            foreach (var listed in there)
            {
                if (EditorUtility.DisplayCancelableProgressBar("Plant trees", $"Terrain {count + 1} of {there.Length}", (float)count / there.Length)) break;
                var terrain = existing[listed.raw];
                SetFile<SkiRunGizmos>(terrain, "skiData", folder, listed.skiData);
                planting.Plant(terrain, trees);
                EditorSceneManager.MarkSceneDirty(terrain.gameObject.scene);
                count++;
            }
        }
        finally
        {
            EditorUtility.ClearProgressBar();
            AssetDatabase.SaveAssets();
        }
        message = planting.Message.Trim();
        if (count < there.Length) message = $"Stopped after {count} of {there.Length} terrains. {message}";
        var missing = list.terrains.Except(there).Select(listed => Path.GetFileNameWithoutExtension(listed.raw)).ToArray();
        if (missing.Length > 0) message += $" Not in this scene: {string.Join(", ", missing)}.";
        Debug.Log(message);
        return true;
    }

    class Planting
    {
        readonly List<string> bare = new List<string>();
        int count;

        public void Plant(Terrain terrain, StrataTreeSettings trees)
        {
            var component = terrain.GetComponent<StrataTrees>();
            if (component == null) component = terrain.gameObject.AddComponent<StrataTrees>();
            component.Settings = trees;
            component.Replace();
            count += component.Planted;
            if (terrain.GetComponent<SkiRunGizmos>().ForestArea <= 0) bare.Add(terrain.name);
        }

        public string Message => $" Planted {StrataTrees.Count(count)} trees." +
            (bare.Count == 0 ? "" : $" No forest areas, so no trees from Strata: {string.Join(", ", bare)}.");
    }

    static string FindTreeProblem(string folder, Listed[] terrains, StrataTreeSettings trees)
    {
        if (trees == null) return null;
        string problem = trees.FindProblem();
        foreach (var listed in terrains.Where(listed => listed.skiData != ""))
        {
            if (problem != null) return problem;
            string path = $"{folder}/{listed.skiData}";
            if (!File.Exists(path)) return $"{listed.skiData} is missing. Save the terrains from Strata again.";
            float area = SkiRunGizmos.FindForestArea(File.ReadAllText(path));
            if (area < 0) return $"{listed.skiData} is damaged or from another version. Save the terrains from Strata again.";
            problem = StrataTrees.FindTooMany(Path.GetFileNameWithoutExtension(listed.raw), StrataTrees.Estimate(area, trees));
        }
        return problem;
    }

    static TerrainList Read(string path, out string problem)
    {
        TerrainList list = null;
        try
        {
            // Read from disk, as Unity may not have noticed a new version yet.
            list = JsonUtility.FromJson<TerrainList>(File.ReadAllText(path));
        }
        catch (Exception error) when (error is IOException || error is ArgumentException) { }
        bool valid = list != null && list.format == "strata-terrains" && list.version == 1 && list.terrains != null &&
            list.terrains.Length > 0 && list.resolution > 1 && list.mapSize > 0 && list.worldHeight > 0;
        problem = valid ? null : $"{path} is not a version 1 list of Strata terrains. Save the terrains from Strata again.";
        return valid ? list : null;
    }

    static string FindProblem(string folder, TerrainList list, TerrainLayer[] layers, Func<Listed, bool> paints)
    {
        foreach (var listed in list.terrains)
        {
            foreach (string name in new[] { listed.raw, listed.skiData, listed.textures })
                if (name != "" && !File.Exists($"{folder}/{name}"))
                    return $"{name} is missing. Save the terrains from Strata again.";
            if (new FileInfo($"{folder}/{listed.raw}").Length != 2L * list.resolution * list.resolution)
                return $"{listed.raw} does not have the right size. Save the terrains from Strata again.";
        }
        var used = new bool[Surfaces.Length];
        foreach (var listed in list.terrains.Where(paints))
            if (!FindSurfaces($"{folder}/{listed.textures}", used))
                return $"{listed.textures} is damaged or from another version. Save the terrains from Strata again.";
        var missing = Surfaces.Where((_, i) => used[i] && layers[i] == null).ToArray();
        return missing.Length == 0 ? null : $"Choose a Terrain Layer for: {string.Join(", ", missing)}.";
    }

    /// Marks the surfaces that a textures file uses; its layout is described in StrataTextures.
    static bool FindSurfaces(string path, bool[] used)
    {
        byte[] bytes = File.ReadAllBytes(path);
        const int header = 16;
        if (bytes.Length < header || bytes[0] != 'S' || bytes[1] != 'T' || bytes[2] != 'E' || bytes[3] != 'X' ||
            bytes[4] + 256 * bytes[5] != 1 || bytes[6] + 256 * bytes[7] != Surfaces.Length) return false;
        long columns = bytes[8] + 256L * bytes[9] + 65536L * bytes[10];
        if (bytes[11] != 0 || columns < 16 || columns > 4096 || bytes.Length != header + columns * columns * Surfaces.Length) return false;
        for (int i = header; i < bytes.Length; i++)
            if (bytes[i] != 0) used[(i - header) % Surfaces.Length] = true;
        return true;
    }

    static string AssetPath(string folder, Listed listed) => $"{folder}/{Path.GetFileNameWithoutExtension(listed.raw)}.asset";

    /// Whether an earlier import made this terrain, also for another scene: painting is in its data.
    static bool HasData(string folder, Listed listed) => File.Exists(AssetPath(folder, listed));

    /// Terrains of the open scene that an earlier import made, by the name of their .raw file.
    static Dictionary<string, Terrain> FindInScene(string folder, TerrainList list)
    {
        folder = folder.Replace('\\', '/');
        var byPath = new Dictionary<string, Terrain>();
        foreach (var terrain in Resources.FindObjectsOfTypeAll<Terrain>())
        {
            if (terrain.terrainData == null || EditorUtility.IsPersistent(terrain) || !terrain.gameObject.scene.IsValid()) continue;
            byPath[AssetDatabase.GetAssetPath(terrain.terrainData)] = terrain;
        }
        var found = new Dictionary<string, Terrain>();
        foreach (var listed in list.terrains)
            if (byPath.TryGetValue(AssetPath(folder, listed), out var terrain)) found[listed.raw] = terrain;
        return found;
    }

    /// Returns false only if the textures could not be painted.
    static bool ImportOne(string folder, TerrainList list, Listed listed, ref Terrain terrain, Transform parent, TerrainLayer[] layers, bool paint)
    {
        string assetPath = AssetPath(folder, listed);
        var data = AssetDatabase.LoadAssetAtPath<TerrainData>(assetPath);
        if (data == null)
        {
            data = new TerrainData();
            data.SetDetailResolution(1024, 32); // as in Unity's own new terrains; 0 allows no grass
            AssetDatabase.CreateAsset(data, assetPath);
        }
        if (data.heightmapResolution != list.resolution) data.heightmapResolution = list.resolution;
        // After the resolution, which changes the size.
        data.size = new Vector3(list.mapSize, list.worldHeight, list.mapSize);
        SetHeights(data, File.ReadAllBytes($"{folder}/{listed.raw}"), list.resolution);

        if (terrain == null)
        {
            var created = Terrain.CreateTerrainGameObject(data);
            created.name = Path.GetFileNameWithoutExtension(listed.raw);
            created.transform.SetParent(parent, false);
            terrain = created.GetComponent<Terrain>();
        }
        terrain.transform.localPosition = new Vector3(listed.x * list.mapSize, 0, -listed.y * list.mapSize);
        terrain.allowAutoConnect = true;
        terrain.groupingID = 0;

        SetFile<SkiRunGizmos>(terrain, "skiData", folder, listed.skiData);
        var textures = SetFile<StrataTextures>(terrain, "textures", folder, listed.textures);
        if (textures != null && listed.textures != "")
        {
            var fields = new SerializedObject(textures);
            for (int i = 0; i < Surfaces.Length; i++)
                if (layers[i] != null) fields.FindProperty(Surfaces[i]).objectReferenceValue = layers[i];
            fields.ApplyModifiedPropertiesWithoutUndo();
        }
        bool painted = !paint || textures.Apply();
        EditorUtility.SetDirty(data);
        EditorUtility.SetDirty(terrain);
        return painted;
    }

    static void SetHeights(TerrainData data, byte[] raw, int resolution)
    {
        for (int first = 0; first < resolution; first += BlockRows)
        {
            int rows = Mathf.Min(BlockRows, resolution - first);
            var block = new float[rows, resolution]; // rows run north, like those in the file
            int at = first * resolution * 2;
            for (int row = 0; row < rows; row++)
                for (int column = 0; column < resolution; column++, at += 2)
                    block[row, column] = (raw[at] + 256 * raw[at + 1]) / 65535f;
            data.SetHeightsDelayLOD(0, first, block);
        }
        data.SyncHeightmap();
    }

    /// Give a component its file, or take away the one from an earlier set.
    static T SetFile<T>(Terrain terrain, string field, string folder, string name) where T : MonoBehaviour
    {
        var component = terrain.GetComponent<T>();
        if (component == null)
        {
            if (name == "") return null;
            component = terrain.gameObject.AddComponent<T>();
        }
        var fields = new SerializedObject(component);
        // Emptied first, so that the component notices a new version of the same file.
        fields.FindProperty(field).objectReferenceValue = null;
        fields.ApplyModifiedPropertiesWithoutUndo();
        if (name == "") return component;
        fields.FindProperty(field).objectReferenceValue = AssetDatabase.LoadAssetAtPath<TextAsset>($"{folder}/{name}");
        fields.ApplyModifiedPropertiesWithoutUndo();
        return component;
    }
}
#endif
