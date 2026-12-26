// SPDX-License-Identifier: GPL-2.0-or-later

/**
 * Places windows in rows, as large as fits, all at the same scale and never enlarged.
 * It imports nothing, so Node can test it.
 *
 * @param {{width: number, height: number}[]} sizes - at least one
 * @param {{width: number, height: number}} area
 * @param {number} gap - between windows, and below each for its title
 * @returns {{columns: number, places: {x: number, y: number, width: number, height: number}[]}}
 */
export function arrange(sizes, area, gap) {
    const widest = Math.max(...sizes.map(size => size.width));
    const tallest = Math.max(...sizes.map(size => size.height));
    let columns = 1;
    let scale = 0;
    for (let count = 1; count <= sizes.length; count++) {
        const rows = Math.ceil(sizes.length / count);
        const fits = Math.min(1,
            (area.width - gap * (count - 1)) / count / widest,
            (area.height - gap * rows) / rows / tallest);
        if (fits > scale) {
            scale = fits;
            columns = count;
        }
    }

    const rows = Math.ceil(sizes.length / columns);
    const cellWidth = widest * scale + gap;
    const cellHeight = tallest * scale + gap;
    const top = (area.height - rows * cellHeight) / 2;
    const places = sizes.map((size, index) => {
        const row = Math.floor(index / columns);
        const inRow = Math.min(columns, sizes.length - row * columns);
        const left = (area.width - inRow * cellWidth) / 2;
        const width = size.width * scale;
        const height = size.height * scale;
        return {
            x: Math.round(left + (index % columns) * cellWidth + (cellWidth - width) / 2),
            y: Math.round(top + row * cellHeight + (cellHeight - gap - height) / 2),
            width: Math.round(width),
            height: Math.round(height),
        };
    });
    return {columns, places};
}
