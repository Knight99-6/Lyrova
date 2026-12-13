//go:build windows

package main

import (
	"fmt"
	"syscall"
	"unsafe"
)

// Windows DPAPI：CryptProtectData 绑当前 Windows 账号加密，
// 凭据文件拷到别的账号/电脑解不开。CRYPTPROTECT_UI_FORBIDDEN
// 禁止弹 UI，sidecar 无窗口运行也不能卡在弹窗上。
const cryptProtectUIForbidden = 0x1

type dataBlob struct {
	cbData uint32
	pbData *byte
}

var (
	crypt32DLL        = syscall.NewLazyDLL("Crypt32.dll")
	procCryptProtect  = crypt32DLL.NewProc("CryptProtectData")
	procCryptUnprot   = crypt32DLL.NewProc("CryptUnprotectData")
	kernel32DLL       = syscall.NewLazyDLL("kernel32.dll")
	procLocalFreeFunc = kernel32DLL.NewProc("LocalFree")
)

func dpapiCall(proc *syscall.LazyProc, in []byte) ([]byte, error) {
	if len(in) == 0 {
		return nil, fmt.Errorf("DPAPI 输入为空")
	}
	inBlob := dataBlob{cbData: uint32(len(in)), pbData: &in[0]}
	var outBlob dataBlob
	r, _, errno := proc.Call(
		uintptr(unsafe.Pointer(&inBlob)),
		0, // 描述/说明输出，不需要
		0, // 附加熵，不用
		0, // 保留
		0, // 提示结构，不用
		uintptr(cryptProtectUIForbidden),
		uintptr(unsafe.Pointer(&outBlob)),
	)
	if r == 0 {
		return nil, fmt.Errorf("DPAPI 调用失败: %w", errno)
	}
	defer procLocalFreeFunc.Call(uintptr(unsafe.Pointer(outBlob.pbData)))
	out := make([]byte, outBlob.cbData)
	copy(out, unsafe.Slice(outBlob.pbData, outBlob.cbData))
	return out, nil
}

func dpapiProtect(plain []byte) ([]byte, error) {
	return dpapiCall(procCryptProtect, plain)
}

func dpapiUnprotect(blob []byte) ([]byte, error) {
	return dpapiCall(procCryptUnprot, blob)
}
