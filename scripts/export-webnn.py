"""Regenerate WebNN graphs from the integrity-checked local MediaPipe assets.
Developer utility only. Requires Python, numpy and tflite==2.18.0.
"""
import hashlib
import json
import math
import struct
from pathlib import Path
from zipfile import ZIP_STORED, ZipFile

import numpy as np
import tflite as tf

ROOT = Path(__file__).resolve().parents[1]
DEST = ROOT / "src/core/tracking/webnn/models"
BUNDLES = [
    ("hand-full-v1/hand_landmarker", "fbc2a30080c3c557093b5ddfc334698132eb341044ccee322ccf8bcf3607cde1", [
        ("hand_detector", "palm", ["boxes", "scores"]),
        ("hand_landmarks_detector", "hand", ["points", "presence", "side", "world"])]),
    ("pose-lite-v1/pose_landmarker_lite", "59929e1d1ee95287735ddd833b19cf4ac46d29bc7afddbbf6753c459690d574a", [
        ("pose_detector", "person", ["boxes", "scores"]),
        ("pose_landmarks_detector", "body", ["points", "presence", None, "heatmap", "world"])])
]
NAMES = {v: k for k, v in vars(tf.BuiltinOperator).items() if k.isupper()}


def unpack(table, cls):
    value = cls()
    value.Init(table.Bytes, table.Pos)
    return value


def sparse_vector(table, kind):
    cls = {1: tf.Int32Vector, 2: tf.Uint16Vector, 3: tf.Uint8Vector}[kind]
    return unpack(table, cls).ValuesAsNumpy()


def export(data, member_offset, name, output_names):
    model = tf.Model.GetRootAsModel(data)
    graph = model.Subgraphs(0)
    shape = lambda i: graph.Tensors(i).ShapeAsNumpy().tolist()
    raw = lambda i: model.Buffers(graph.Tensors(i).Buffer()).DataAsNumpy()
    integers = lambda i: raw(i).view("<i4").tolist()
    ops, refs, constants = [], {}, {}
    base = np.frombuffer(data, dtype=np.uint8).ctypes.data

    def span(view):
        return [member_offset + view.ctypes.data-base, view.size, view.itemsize]
    inp = graph.Inputs(0)
    outputs = {key: int(graph.Outputs(i)) for i, key in enumerate(output_names) if key}
    needed = set(outputs.values())
    ordered = [graph.Operators(i) for i in range(graph.OperatorsLength())]
    for op in reversed(ordered):
        if op.Outputs(0) in needed:
            needed.update(op.InputsAsNumpy().tolist())

    def constant(i, layout):
        key = (i, layout)
        if key in constants:
            return constants[key]
        tensor = graph.Tensors(i)
        assert tensor.Type() == tf.TensorType.FLOAT16
        dims = shape(i)
        data_view = raw(i)
        cfg = dict(shape=dims, bytes=span(data_view))
        sparse = tensor.Sparsity()
        if sparse:
            assert sparse.TraversalOrderAsNumpy().tolist() == list(range(len(dims)))
            axis = sparse.DimMetadata(len(dims) - 1)
            assert all(sparse.DimMetadata(j).Format() == 0 for j in range(len(dims)-1)) and axis.Format() == 1
            segments = sparse_vector(axis.ArraySegments(), axis.ArraySegmentsType())
            indices = sparse_vector(axis.ArrayIndices(), axis.ArrayIndicesType())
            assert len(segments) == math.prod(dims[:-1]) + 1 and segments[-1] == len(indices)
            cfg.update(segments=span(segments), indices=span(indices))
        if layout in ("conv", "depth", "slope"):
            cfg["layout"] = layout
        key_id = -(len(constants) + 1)
        ops.append(["constant", key_id, [], cfg])
        constants[key] = key_id
        return key_id

    for op in ordered:
        out = op.Outputs(0)
        if out not in needed:
            continue
        kind = NAMES[model.OperatorCodes(op.OpcodeIndex()).BuiltinCode()]
        ids = op.InputsAsNumpy().tolist()
        options = lambda cls: unpack(op.BuiltinOptions(), cls)
        if kind in ("DEQUANTIZE", "DENSIFY"):
            refs[out] = refs.get(ids[0], ids[0])
            continue
        cfg = {}
        if kind in ("CONV_2D", "DEPTHWISE_CONV_2D", "MAX_POOL_2D"):
            pool = kind == "MAX_POOL_2D"
            depth = kind == "DEPTHWISE_CONV_2D"
            opt = options(tf.Pool2DOptions if pool else tf.DepthwiseConv2DOptions if depth else tf.Conv2DOptions)
            kernel = [opt.FilterHeight(), opt.FilterWidth()] if pool else shape(ids[1])[1:3]
            strides = [opt.StrideH(), opt.StrideW()]
            dilations = [1, 1] if pool else [opt.DilationHFactor(), opt.DilationWFactor()]
            padding = []
            for before, after, k, s, d in zip(shape(ids[0])[1:3], shape(out)[1:3], kernel, strides, dilations):
                total = max(0, (after-1)*s + (k-1)*d + 1-before) if opt.Padding() == tf.Padding.SAME else 0
                padding.extend([total//2, total-total//2])
            cfg = dict(strides=strides, padding=padding, dilations=dilations)
            if pool:
                cfg["windowDimensions"] = kernel
            else:
                ids = [ids[0], constant(refs[ids[1]], "depth" if depth else "conv"), constant(refs[ids[2]], "bias")]
                if depth:
                    cfg["groups"] = shape(ids[0])[-1]
            activation = opt.FusedActivationFunction()
            assert activation in (0, 1, 3)
            kind = "pool" if pool else "conv"
            ops.append([kind, out, ids, cfg])
            if activation:
                ops.append(["relu6" if activation == 3 else "relu", out, [out], {}])
            continue
        if kind == "PAD":
            pads = np.array(integers(ids.pop())).reshape(4, 2)[[0, 3, 1, 2]]
            cfg = dict(begin=pads[:, 0].tolist(), end=pads[:, 1].tolist())
        elif kind == "RESHAPE":
            cfg = dict(shape=shape(out), nhwc=len(shape(ids[0])) == 4)
            ids = ids[:1]
        elif kind == "ADD":
            activation = options(tf.AddOptions).FusedActivationFunction()
            assert activation in (0, 1, 3)
            ops.append(["ADD", out, ids, {}])
            if activation:
                ops.append(["relu6" if activation == 3 else "relu", out, [out], {}])
            continue
        elif kind == "PRELU":
            ids[1] = constant(refs[ids[1]], "slope")
        elif kind == "RESIZE_BILINEAR":
            opt = options(tf.ResizeBilinearOptions)
            assert opt.HalfPixelCenters() and not opt.AlignCorners()
            cfg = dict(sizes=integers(ids.pop()))
        elif kind == "CONCATENATION":
            assert len(shape(out)) == 3
            cfg = dict(axis=options(tf.ConcatenationOptions).Axis())
        elif kind == "DEPTH_TO_SPACE":
            cfg = dict(block=options(tf.DepthToSpaceOptions).BlockSize(), inputShape=shape(ids[0]))
        elif kind == "MEAN":
            assert integers(ids.pop()) == [1, 2] and not options(tf.ReducerOptions).KeepDims()
        elif kind == "FULLY_CONNECTED":
            ids = [ids[0], constant(refs[ids[1]], "matrix"), constant(refs[ids[2]], "bias")]
        elif kind not in ("LOGISTIC", "RELU", "RELU6"):
            raise ValueError(kind)
        ops.append([kind, out, ids, cfg])

    # Graph recipes reference byte ranges in the original, uncompressed .task.
    # No second copy of the weights is needed in the repository or browser cache.
    recipe = dict(size=shape(inp)[1], input=inp, ops=ops, outputs=outputs)
    (DEST / (name + ".json")).write_text(json.dumps(recipe, separators=(",", ":")) + "\n")


if __name__ == "__main__":
    DEST.mkdir(exist_ok=True)
    for filename, digest, models in BUNDLES:
        path = ROOT / "public/assets/mediapipe" / (filename + ".task")
        if hashlib.sha256(path.read_bytes()).hexdigest() != digest:
            raise ValueError(f"Unexpected model digest: {path}")
        with ZipFile(path) as archive:
            for source, name, outputs in models:
                member = archive.getinfo(source + ".tflite")
                assert member.compress_type == ZIP_STORED
                n, extra = struct.unpack_from("<HH", path.read_bytes(), member.header_offset+26)
                export(archive.read(member), member.header_offset+30+n+extra, name, outputs)
