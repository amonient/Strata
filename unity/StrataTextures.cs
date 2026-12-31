using System;
using System.Collections.Generic;
using UnityEngine;
#if UNITY_EDITOR
using UnityEditor;
#endif

/// Paints a Strata "Save textures" file on the terrain it belongs to. Choose a Terrain Layer for
/// each surface and press Apply. This replaces every texture already painted on the terrain.
[RequireComponent(typeof(Terrain))]
public class StrataTextures : MonoBehaviour
{
    [SerializeField, Tooltip("The .bytes file with the same name as the terrain's .raw file.")]
    TextAsset textures;

    [Header("Terrain Layers")]
    [SerializeField, Tooltip("Beds and banks of rivers and lakes, and the sea floor.")]
    TerrainLayer shore;
    [SerializeField, Tooltip("Ski runs.")]
    TerrainLayer piste;
    [SerializeField] TerrainLayer rock;
    [SerializeField] TerrainLayer snow;
    [SerializeField, Tooltip("Loose stones on ground just less steep than rock.")]
    TerrainLayer scree;
    [SerializeField, Tooltip("Everything else.")]
    TerrainLayer grass;

    // The file is little-endian: "STEX", uint16 version, uint16 surfaces, uint32 points along each
    // edge, float32 map size in metres. Then one byte per surface for every point, adding up to
    // 255, from the south-west corner eastwards and then row by row to the north.
    const int HeaderBytes = 16;
    static readonly string[] Names = { "Shore", "Piste", "Rock", "Snow", "Scree", "Grass" };

    // Rows painted at a time, so that large files do not need one huge array.
    const int BlockRows = 64;

    /// Paint the terrain. Returns false and changes nothing if the file or a layer is missing.
    public bool Apply()
    {
        var terrainData = GetComponent<Terrain>().terrainData;
        if (textures == null || terrainData == null)
        {
            Debug.LogError("Strata Textures needs a textures file and a terrain with data.", this);
            return false;
        }

        byte[] bytes = textures.bytes;
        int surfaces = Names.Length;
        if (bytes.Length < HeaderBytes || bytes[0] != 'S' || bytes[1] != 'T' || bytes[2] != 'E' || bytes[3] != 'X' ||
            ReadUInt16(bytes, 4) != 1 || ReadUInt16(bytes, 6) != surfaces)
        {
            Debug.LogError($"{textures.name} is not a version 1 Strata textures file.", this);
            return false;
        }
        long columns = ReadUInt16(bytes, 8) + 65536L * ReadUInt16(bytes, 10);
        if (columns < 16 || columns > 4096 || bytes.Length != HeaderBytes + columns * columns * surfaces)
        {
            Debug.LogError($"{textures.name} is damaged or incomplete. Save it from Strata again.", this);
            return false;
        }
        int size = (int)columns;

        // Unused surfaces are left out, because more than four layers take longer to draw.
        var used = new bool[surfaces];
        for (int i = HeaderBytes; i < bytes.Length; i++)
            if (bytes[i] != 0) used[(i - HeaderBytes) % surfaces] = true;

        TerrainLayer[] chosen = { shore, piste, rock, snow, scree, grass };
        var missing = new List<string>();
        var layers = new List<TerrainLayer>();
        var target = new int[surfaces]; // place in "layers"; surfaces may share one
        for (int s = 0; s < surfaces; s++)
        {
            if (!used[s]) continue;
            if (chosen[s] == null)
            {
                missing.Add(Names[s]);
                continue;
            }
            target[s] = layers.IndexOf(chosen[s]);
            if (target[s] >= 0) continue;
            target[s] = layers.Count;
            layers.Add(chosen[s]);
        }
        if (missing.Count > 0)
        {
            Debug.LogError($"This terrain also needs a Terrain Layer for: {string.Join(", ", missing)}.", this);
            return false;
        }

        float mapSize = ReadSingle(bytes, 12);
        if (Mathf.Abs(terrainData.size.x - mapSize) > 0.5f || Mathf.Abs(terrainData.size.z - mapSize) > 0.5f)
            Debug.LogWarning($"{textures.name} is for a terrain of {mapSize} x {mapSize} m, but this one is {terrainData.size.x} x {terrainData.size.z} m.", this);

        terrainData.terrainLayers = layers.ToArray();
        terrainData.alphamapResolution = size;
        for (int first = 0; first < size; first += BlockRows)
        {
            int rows = Mathf.Min(BlockRows, size - first);
            var block = new float[rows, size, layers.Count]; // rows run north, like those in the file
            int at = HeaderBytes + first * size * surfaces;
            for (int row = 0; row < rows; row++)
                for (int column = 0; column < size; column++)
                    for (int s = 0; s < surfaces; s++, at++)
                        if (bytes[at] != 0) block[row, column, target[s]] += bytes[at] / 255f;
            terrainData.SetAlphamaps(0, first, block);
        }
#if UNITY_EDITOR
        EditorUtility.SetDirty(terrainData);
#endif
        return true;
    }

    static int ReadUInt16(byte[] bytes, int at) => bytes[at] | bytes[at + 1] << 8;

    static float ReadSingle(byte[] bytes, int at)
    {
        var value = new byte[4];
        Array.Copy(bytes, at, value, 0, 4);
        if (!BitConverter.IsLittleEndian) Array.Reverse(value);
        return BitConverter.ToSingle(value, 0);
    }
}

#if UNITY_EDITOR
[CustomEditor(typeof(StrataTextures))]
class StrataTexturesEditor : Editor
{
    public override void OnInspectorGUI()
    {
        DrawDefaultInspector();
        EditorGUILayout.Space();
        if (!GUILayout.Button("Apply")) return;
        if (EditorUtility.DisplayDialog(
            "Apply Strata textures",
            "Replace the textures on this terrain? Anything painted by hand is lost, and this cannot be undone.",
            "Replace", "Cancel"))
            ((StrataTextures)target).Apply();
        GUIUtility.ExitGUI();
    }
}
#endif
