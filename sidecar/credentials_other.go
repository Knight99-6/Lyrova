//go:build !windows

package main

// 非 Windows 无 DPAPI，返回不支持，凭据回退 AES-256-GCM。
func dpapiProtect(plain []byte) ([]byte, error) {
	return nil, errDPAPIUnsupported
}

func dpapiUnprotect(blob []byte) ([]byte, error) {
	return nil, errDPAPIUnsupported
}
