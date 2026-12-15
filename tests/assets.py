"""Reopen the editable projects, check all referenced files and parse the binary exports.
Run this test in Blender background mode with --factory-startup --python-exit-code 1.
"""
from pathlib import Path
import bpy
import json
import struct

root = Path(__file__).resolve().parents[1]

def read_glb(path):
    with path.open('rb') as stream:
        magic, version, total, size, kind = struct.unpack('<4sIII4s', stream.read(20))
        assert (magic, version, kind) == (b'glTF', 2, b'JSON')
        assert total == path.stat().st_size
        return json.loads(stream.read(size))

for name in ('vanguard', 'hostiles', 'foundry'):
    path = root/'source'/(name+'.blend')
    bpy.ops.wm.open_mainfile(filepath=str(path), load_ui=False, use_scripts=False)
    meshes = [ob for ob in bpy.context.scene.objects if ob.type=='MESH']
    assert meshes and all(len(ob.data.vertices) for ob in meshes)
    assert not bpy.data.libraries, 'Unexpected linked library'
    for image in bpy.data.images:
        if image.source == 'FILE' and not image.packed_file and image.filepath:
            assert Path(bpy.path.abspath(image.filepath)).is_file(), image.filepath
    data = read_glb(root/'web'/'public'/(name+'.glb'))
    assert all('uri' not in entry for entry in data['buffers'] + data.get('images',[]))
    primitives = [prim for mesh in data['meshes'] for prim in mesh['primitives']]
    assert all(prim.get('mode',4) == 4 for prim in primitives)
    triangles = sum(data['accessors'][prim['indices']]['count']//3 for prim in primitives)
    print(name,'editable mesh objects',len(meshes),'GLB nodes',len(data['nodes']),
          'triangle count',triangles,flush=True)
    assert triangles > 10000
print('All Blender sources and embedded GLBs opened successfully.')
