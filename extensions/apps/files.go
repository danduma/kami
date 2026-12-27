// Package shippedapps holds the Apps that come with Kami. Each folder is the project of
// one App, with its finished page in page/. They are plain pages, so nothing is built.
// See README.md.
package shippedapps

import "embed"

//go:embed all:posts
var Files embed.FS
