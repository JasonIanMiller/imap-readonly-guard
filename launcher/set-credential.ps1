# Stores a GENERIC credential in Windows Credential Manager from a masked prompt.
# Run it yourself in a normal PowerShell window. The secret is typed at a masked prompt
# (asterisks), is never echoed, never passed on a command line and never written to a file.
param(
    [string]$Target = 'imap-readonly-guard',
    [string]$User   # the mailbox user name; asked for when left out
)

$ErrorActionPreference = 'Stop'

Add-Type -Namespace ImapMcp -Name CredWriter -MemberDefinition @'
[StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
public struct CREDENTIAL {
    public uint Flags;
    public uint Type;
    public string TargetName;
    public string Comment;
    public System.Runtime.InteropServices.ComTypes.FILETIME LastWritten;
    public uint CredentialBlobSize;
    public IntPtr CredentialBlob;
    public uint Persist;
    public uint AttributeCount;
    public IntPtr Attributes;
    public string TargetAlias;
    public string UserName;
}
[DllImport("advapi32.dll", EntryPoint = "CredWriteW", CharSet = CharSet.Unicode, SetLastError = true)]
public static extern bool CredWrite([In] ref CREDENTIAL credential, uint flags);
'@

function Write-GenericCredential {
    param([string]$Target, [string]$User, [System.Security.SecureString]$Secret)
    if ($Secret.Length -eq 0) { throw 'empty secret; nothing stored' }
    $CRED_TYPE_GENERIC = 1
    $CRED_PERSIST_LOCAL_MACHINE = 2   # stays on this PC; does not roam
    # Decrypt straight into unmanaged memory as UTF-16LE; no managed string ever holds the secret.
    $ptr = [Runtime.InteropServices.Marshal]::SecureStringToGlobalAllocUnicode($Secret)
    try {
        $cred = New-Object ImapMcp.CredWriter+CREDENTIAL
        $cred.Type = $CRED_TYPE_GENERIC
        $cred.TargetName = $Target
        $cred.UserName = $User
        $cred.Comment = 'Mailbox password for the read-only IMAP MCP server'
        $cred.Persist = $CRED_PERSIST_LOCAL_MACHINE
        $cred.CredentialBlobSize = [uint32]($Secret.Length * 2)
        $cred.CredentialBlob = $ptr
        if (-not [ImapMcp.CredWriter]::CredWrite([ref]$cred, 0)) {
            throw "CredWrite failed (Win32 error $([Runtime.InteropServices.Marshal]::GetLastWin32Error()))"
        }
    }
    finally {
        [Runtime.InteropServices.Marshal]::ZeroFreeGlobalAllocUnicode($ptr)
    }
}

# Dot-sourcing this file (tests) defines the function without prompting.
if ($MyInvocation.InvocationName -ne '.') {
    if (-not $User) { $User = Read-Host -Prompt 'Mailbox user name (usually your email address)' }
    if (-not $User) { throw 'no user name; nothing stored' }
    $secret = Read-Host -AsSecureString -Prompt "Password for $User (input is hidden)"
    try { Write-GenericCredential -Target $Target -User $User -Secret $secret }
    finally { $secret.Dispose() }
    Write-Host "Stored credential '$Target' for $User in Windows Credential Manager."
}
