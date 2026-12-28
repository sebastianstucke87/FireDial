// What fills the space a preview leaves in a tile of another shape: the colors of the preview's own
// edges, carried on to the tile's. An edge of one color gives that color, others a gradient. Edges
// with too much going on, such as a face or a street, would smear: the preview's main color instead.

import { toHex } from './color.ts'

const DEPTH = 3 // px of the edge that count
const NEAR = 24 // up to this distance, two colors pass as the same
const STOPS = 9 // colors of a gradient
const REACH = 0.08 // the part of the edge, to both sides, that a gradient's color is taken from
const PLAIN = 0.9 // this share of an edge near one color: an edge of that color
const GROUND = 0.6 // with both corners in it too, this share will do: something only touches the edge
const STEP = 150 // the most a gradient's color may differ from the next: beyond, it looks like bars

// By the shape of the box a preview is in, 16:9 or a square; '' for an image that can't be read.
export interface Fill {
  wide: string
  square: string
}

type Color = readonly [red: number, green: number, blue: number]
type Edge = readonly (readonly Color[])[] // from one corner to the other, the pixels at each place

export interface Pixels {
  data: ArrayLike<number> // RGBA, as in ImageData
  width: number
  height: number
}

function distance(a: Color, b: Color): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
}

function mean(colors: readonly Color[]): Color {
  const share = (channel: 0 | 1 | 2): number => colors.reduce((sum, color) => sum + color[channel], 0) / colors.length
  return [share(0), share(1), share(2)]
}

// Of each channel: unlike the mean, one odd pixel doesn't move it.
function median(colors: readonly Color[]): Color {
  const middle = (channel: 0 | 1 | 2): number => Uint8Array.from(colors, (color) => color[channel]).toSorted()[colors.length >> 1] ?? 0
  return [middle(0), middle(1), middle(2)]
}

// The color most pixels have, more or less. Counted in groups first; what the groups' borders split
// comes together around the largest one.
function dominant(colors: readonly Color[]): Color {
  const groups = Map.groupBy(colors, ([red, green, blue]) => ((red >> 4) << 8) | ((green >> 4) << 4) | (blue >> 4))
  const center = mean([...groups.values()].reduce((most, group) => (group.length > most.length ? group : most)))
  return mean(colors.filter((color) => distance(color, center) <= NEAR))
}

// The edge at the start (left, top) or the end; null when the image is see-through there.
function edgeOf({ data, width, height }: Pixels, sides: boolean, atEnd: boolean): Edge | null {
  const [length, across] = sides ? [height, width] : [width, height]
  const edge: Color[][] = []
  for (let along = 0; along < length; along++) {
    const place: Color[] = []
    for (let depth = 0; depth < DEPTH; depth++) {
      const inwards = atEnd ? across - 1 - depth : depth
      const index = (sides ? along * width + inwards : inwards * width + along) * 4
      if ((data[index + 3] ?? 0) < 255) return null
      place.push([data[index] ?? 0, data[index + 1] ?? 0, data[index + 2] ?? 0])
    }
    edge.push(place)
  }
  return edge
}

function reachOf(edge: Edge): number {
  return Math.max(2, Math.round(edge.length * REACH))
}
function around(edge: Edge, at: number): Color {
  return median(edge.slice(Math.max(0, at - reachOf(edge)), at + reachOf(edge) + 1).flat())
}

// null when it would look like bars.
function gradientOf(edge: Edge): Color[] | null {
  const colors = Array.from({ length: STOPS }, (_, stop) => around(edge, Math.round((stop * (edge.length - 1)) / (STOPS - 1))))
  return colors.slice(1).every((color, at) => distance(color, colors[at] ?? color) <= STEP) ? colors : null
}

// The edge's one color, null when it has several.
function plainColor(edge: Edge): Color | null {
  const color = dominant(edge.flat())
  const near = (place: Color): boolean => distance(place, color) <= NEAR
  const share = edge.flat().filter(near).length / edge.flat().length
  const corners = [edge.slice(0, reachOf(edge)), edge.slice(-reachOf(edge))].map((corner) => median(corner.flat()))
  return share >= PLAIN || (share >= GROUND && corners.every(near)) ? color : null
}

// A CSS background for the space at the sides of the image, or else above and below it. null: the
// edges don't tell, so the image's main color goes there.
function edgeFill(pixels: Pixels, sides: boolean): string | null {
  const layers: string[] = []
  for (const place of sides ? ['left', 'right'] : ['top', 'bottom']) {
    const edge = edgeOf(pixels, sides, layers.length > 0)
    const plain = edge && plainColor(edge)
    const colors = plain ? [plain, plain] : edge && gradientOf(edge)
    if (!colors) return null
    const shades = colors.map((color) => toHex(...color)).join(', ')
    layers.push(`linear-gradient(to ${sides ? 'bottom' : 'right'}, ${shades}) ${place} / ${sides ? '50% 100%' : '100% 50%'} no-repeat`)
  }
  return layers.join(', ')
}

// main: the image's main color.
export function fillOf(pixels: Pixels, main: string): Fill {
  const shape = pixels.width / pixels.height
  const fill = (box: number): string => edgeFill(pixels, shape < box) ?? main
  return { wide: fill(16 / 9), square: fill(1) }
}
