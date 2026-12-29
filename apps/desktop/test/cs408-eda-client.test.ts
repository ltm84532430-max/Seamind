import { describe, expect, it } from 'vitest';
import {
  computeEdaNodeLayout,
  computeEdaNodePorts,
  defaultComponentAttrs,
  defaultSplitterSlices,
  EDA_KIND_META,
  EDA_PALETTE_GROUPS,
  type EdaNode,
  type EdaProject,
} from '../src/cs408/engines/eda-client';

describe('Rust EDA Client Geometry & Port Parity', () => {
  it('exposes all 40 palette components plus Subcircuit (41 total)', () => {
    const paletteKinds = EDA_PALETTE_GROUPS.flatMap((g) =>
      g.items.map((it) => it.kind),
    );
    expect(paletteKinds.length).toBe(40);
    expect(new Set(paletteKinds).size).toBe(40);
    expect(Object.keys(EDA_KIND_META).length).toBe(41);
    expect(EDA_KIND_META.SUBCIRCUIT).toBeDefined();
  });

  it('computes dynamic ports matching Rust seamind-eda model for Splitter, Mux, RAM, and Subcircuit', () => {
    const project: EdaProject = {
      id: 'p1',
      name: 'Test',
      mainCircuitId: 'main',
      circuits: [
        { id: 'main', name: 'Main', description: '', nodes: [], wires: [] },
        {
          id: 'fa',
          name: 'FullAdder',
          description: '',
          nodes: [
            {
              id: 'a',
              kind: 'INPUT_PIN',
              label: 'A',
              x: 0,
              y: 0,
              attrs: defaultComponentAttrs('INPUT_PIN'),
            },
            {
              id: 'b',
              kind: 'INPUT_PIN',
              label: 'B',
              x: 0,
              y: 40,
              attrs: defaultComponentAttrs('INPUT_PIN'),
            },
            {
              id: 's',
              kind: 'OUTPUT_PIN',
              label: 'S',
              x: 100,
              y: 0,
              attrs: defaultComponentAttrs('OUTPUT_PIN'),
            },
          ],
          wires: [],
        },
      ],
    };

    const splitter: EdaNode = {
      id: 'sp',
      kind: 'SPLITTER',
      label: 'SPL',
      x: 0,
      y: 0,
      attrs: {
        ...defaultComponentAttrs('SPLITTER'),
        bitWidth: 8,
        splitSlices: defaultSplitterSlices(8),
      },
    };
    const spPorts = computeEdaNodePorts(splitter, project);
    expect(spPorts.map((p) => `${p.id}:${p.width}`)).toEqual([
      'bus:8',
      'b0:4',
      'b1:4',
    ]);

    const mux4: EdaNode = {
      id: 'm4',
      kind: 'MUX',
      label: 'MUX4',
      x: 0,
      y: 0,
      attrs: { ...defaultComponentAttrs('MUX'), bitWidth: 8, selectBits: 2 },
    };
    const muxPorts = computeEdaNodePorts(mux4, project);
    expect(muxPorts.map((p) => p.id)).toEqual([
      'd0',
      'd1',
      'd2',
      'd3',
      'sel',
      'out',
    ]);
    expect(muxPorts.find((p) => p.id === 'sel')?.width).toBe(2);
    expect(muxPorts.find((p) => p.id === 'out')?.width).toBe(8);

    const ram: EdaNode = {
      id: 'r0',
      kind: 'RAM',
      label: 'RAM',
      x: 0,
      y: 0,
      attrs: { ...defaultComponentAttrs('RAM'), bitWidth: 16, addrBits: 6 },
    };
    const ramPorts = computeEdaNodePorts(ram, project);
    expect(ramPorts.find((p) => p.id === 'addr')?.width).toBe(6);
    expect(ramPorts.find((p) => p.id === 'dout')?.width).toBe(16);

    const subInst: EdaNode = {
      id: 'fa0',
      kind: 'SUBCIRCUIT',
      label: 'FA0',
      x: 0,
      y: 0,
      attrs: defaultComponentAttrs('SUBCIRCUIT', 'fa'),
    };
    const subPorts = computeEdaNodePorts(subInst, project);
    expect(subPorts.map((p) => `${p.id}:${p.dir}`)).toEqual([
      'a:in',
      'b:in',
      's:out',
    ]);
    const layout = computeEdaNodeLayout(subInst, project);
    expect(layout.pins.length).toBe(3);
    expect(layout.width).toBeGreaterThan(80);
  });
});
