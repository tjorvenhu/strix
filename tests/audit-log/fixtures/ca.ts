/**
 * Ein selbst signiertes Zertifikat nur für Tests (CN=Tyto Test CA, 100 Jahre gültig).
 * Der Schlüssel dazu wurde nach dem Erzeugen verworfen: geprüft wird damit nur,
 * ob ein PEM gelesen und in Form gebracht wird.
 */
export const TEST_CA_PEM = `-----BEGIN CERTIFICATE-----
MIIBVDCB+6ADAgECAhQd77gJslhozoc+yCqZYJTANYFB+jAKBggqhkjOPQQDAjAX
MRUwEwYDVQQDDAxUeXRvIFRlc3QgQ0EwIBcNMjYxMTI2MTgyMTIwWhgPMjEyNjEx
MDIxODIxMjBaMBcxFTATBgNVBAMMDFR5dG8gVGVzdCBDQTBZMBMGByqGSM49AgEG
CCqGSM49AwEHA0IABD0lRL90BvAWyY8MmojQDiIDqCtSOKP1WXnrJSnYI6AmzukU
HNwE6X8pVaWEqBjmbcC0o4D1NNxXyTNG63FpokSjIzAhMA8GA1UdEwEB/wQFMAMB
Af8wDgYDVR0PAQH/BAQDAgEGMAoGCCqGSM49BAMCA0gAMEUCIGOon0V8GwzpDMtG
GI42UNjEP79kUeBCqUxwld0XOAtTAiEA4Y3t/LCSuzHQHXstG73a99Ju8/b3PFK7
LRP/tMo+/Wo=
-----END CERTIFICATE-----
`;
