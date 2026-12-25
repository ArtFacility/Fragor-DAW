// The part of Fragor for Linux that opens plugins. It is a program of its own, inside the other one, because it needs
// the C library of the system and the rest of Fragor does not.
package main

import "fragor/plug"

func main() { plug.Main() }
