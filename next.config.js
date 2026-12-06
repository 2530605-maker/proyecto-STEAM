/** @type {import('next').NextConfig} */
const nextConfig = {
	reactStrictMode: false,

	turbopack: {
		resolveAlias: {
			"@recast-navigation/core": "./src/empty-recast.js",
			"@recast-navigation/generators": "./src/empty-recast.js",
		},
		rules: {
			"*.{fx}": {
				loaders: ["raw-loader"],
				as: "*.js",
			},
		},
	},
};

module.exports = nextConfig;
