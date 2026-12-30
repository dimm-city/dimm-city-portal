// Pictures of the dice as they are on the board: the dice box's own die in its own light, drawn once each. The box gives out no
// three.js of its own, so what is needed here is made from the parts it has.

/** Pixels a side: twice what the largest is shown at. */
const SIDE = 192;
/** How far the box turns the number on the highest face of a kind, in degrees; a d4 has three to a face, and stands on its base here. @type {Record<string, number>} */
const TURNED = { d4: -120, d8: -127.5, d10: -6, d100: -6, d12: 5, d20: -7.5 };

/**
 * @param {any} box - the dice box, once it can roll
 * @param {(theme: any) => Promise<any>} colourSet - the box's colour set for a theme
 */
export function diePictures(box, colourSet) {
	/** Another of a thing the box has. @param {any} thing @param {any[]} args */
	const another = (thing, ...args) => new thing.constructor(...args);
	const renderer = another(box.renderer, { antialias: true, alpha: true, preserveDrawingBuffer: true });
	renderer.setSize(SIDE, SIDE, false);
	const factory = another(box.DiceFactory, { baseScale: 100 });
	factory.setBumpMapping(true);
	const scene = another(box.scene);
	const camera = another(box.camera, 20, 1, 1, 5000);
	camera.position.z = 560;
	const light = box.light.clone();
	light.castShadow = false;
	light.intensity = 1;
	light.position.set(-250, 350, 700);
	light.distance = 0;
	scene.add(light, box.light_amb.clone());
	const vector = (/** @type {number[]} */ ...v) => another(camera.position, ...v);
	const turn = () => another(camera.quaternion);

	/** Turn a die so that its highest number is to the front and upright, seen a little from above. @param {any} die @param {string} type */
	function face(die, type) {
		const { groups, attributes } = die.geometry;
		const { start } = groups.reduce((/** @type {any} */ a, /** @type {any} */ g) => (g.materialIndex > a.materialIndex ? g : a));
		const [a, b, c] = [0, 1, 2].map((n) => vector().fromBufferAttribute(attributes.position, start + n));
		const [u, v] = ['getX', 'getY'].map((get) => [1, 2].map((n) => attributes.uv[get](start + n) - attributes.uv[get](start)));
		// The way up on the picture the face carries
		const up = c.sub(a).multiplyScalar(u[0]).sub(b.sub(a).multiplyScalar(u[1])).multiplyScalar(Math.sign(u[0] * v[1] - u[1] * v[0]));
		die.quaternion.setFromUnitVectors(vector().fromBufferAttribute(attributes.normal, start).normalize(), vector(0, 0, 1));
		up.applyQuaternion(die.quaternion);
		for (const [axis, angle] of /** @type {[any, number][]} */ ([
			[vector(0, 0, 1), Math.atan2(up.x, up.y) + ((TURNED[type] ?? 0) * Math.PI) / 180],
			[vector(1, 0, 0), 0.2],
			[vector(0, 1, 0), 0.15]
		]))
			die.quaternion.premultiply(turn().setFromAxisAngle(axis, angle));
	}

	/** @type {Map<string, Promise<string>>} */
	const drawn = new Map();
	/** One at a time, with a breath between: the page goes on while they are made. @type {Promise<any>} */
	let last = Promise.resolve();
	return {
		/** The address of a picture of a die. @param {string} type - `d4` to `d100` @param {import('./diceLooks.js').DiceTheme} theme */
		of(type, theme) {
			const key = [type, theme.foreground, theme.background, theme.texture, theme.material].join(' ');
			let picture = drawn.get(key);
			if (!picture) {
				picture = last = last.catch(() => {}).then(async () => {
					await new Promise((resolve) => setTimeout(resolve));
					factory.applyColorSet(await colourSet(theme));
					const die = factory.create(type);
					face(die, type);
					scene.add(die);
					renderer.render(scene, camera);
					scene.remove(die);
					for (const material of die.material) for (const part of [material.map, material.bumpMap, material]) part?.dispose();
					factory.materials_cache = {};
					return renderer.domElement.toDataURL();
				});
				drawn.set(key, picture);
			}
			return picture;
		},
		close: () => renderer.dispose()
	};
}
