/**
 * Ein selbst signiertes Zertifikat nur für Tests (CN=Example Test CA, 100 Jahre gültig).
 * Der Schlüssel dazu wurde nach dem Erzeugen verworfen: geprüft wird damit nur,
 * ob ein PEM gelesen und in Form gebracht wird.
 */
export const TEST_CA_PEM = `-----BEGIN CERTIFICATE-----
MIIBezCCASCgAwIBAgIUfqd7yEPxwANq67OvPoEwF/D5uYEwCgYIKoZIzj0EAwIw
GjEYMBYGA1UEAwwPRXhhbXBsZSBUZXN0IENBMCAXDTI2MTIyMjE1NTE0MFoYDzIx
MjYxMTI4MTU1MTQwWjAaMRgwFgYDVQQDDA9FeGFtcGxlIFRlc3QgQ0EwWTATBgcq
hkjOPQIBBggqhkjOPQMBBwNCAARr8Z31Gajf6Xs1KdVqJdwNqN1S3HT+y+hGCJUy
L/SVkIil3hFfFAtdjJ/IBC8vgvad5S+uhk4OfNfd82LvblRjo0IwQDAdBgNVHQ4E
FgQUcagdcmW1SlnUFAtoUCILO++BUv0wDwYDVR0TAQH/BAUwAwEB/zAOBgNVHQ8B
Af8EBAMCAQYwCgYIKoZIzj0EAwIDSQAwRgIhAJRrj+zHzI3QXzDxF05xHWDzFLVK
+3VN4n55D9V3iGt4AiEAoA1T7p3ESIiOkmPQ23zmZF0nPHQZR187d9h8wMcTWyw=
-----END CERTIFICATE-----
`;
