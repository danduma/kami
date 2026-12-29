// Package shippedapps holds the App that comes inside the program: a plain page, so nothing
// is built. The Apps of a business in the other folders are built into the image instead.
// See README.md.
package shippedapps

import "embed"

//go:embed all:posts
var Files embed.FS
