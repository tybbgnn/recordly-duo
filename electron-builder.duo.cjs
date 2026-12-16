const { readFileSync } = require("node:fs");
const path = require("node:path");
const JSON5 = require("json5");

const base = JSON5.parse(readFileSync(path.join(__dirname, "electron-builder.json5"), "utf8"));

module.exports = {
	...base,
	appId: "dev.recordly.duo",
	productName: "Recordly Duo",
	extraMetadata: { ...base.extraMetadata, productName: "Recordly Duo" },
	protocols: [],
	publish: null,
	mac: {
		...base.mac,
		icon: "icons/icons/mac/icon.icns",
		identity: "-",
		notarize: false,
		extendInfo: {
			...base.mac.extendInfo,
			CFBundleDocumentTypes: [],
			UTExportedTypeDeclarations: [],
		},
	},
};
