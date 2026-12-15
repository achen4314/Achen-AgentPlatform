// Achen AgentPlatform CLI helper for the user's default macOS keychain.
// Only operation + opaque account digest are arguments. Secrets use anonymous pipes.
// https://developer.apple.com/documentation/technotes/tn3137-on-mac-keychains
#import <Foundation/Foundation.h>
#import <Security/Security.h>
#include <sys/stat.h>
#include <unistd.h>

#define KEY(x) ((__bridge id)(x))
enum { missing = 2, unavailable = 3, invalid = 4 };

// Reject terminal and file redirection. Node's child_process uses a pipe or socket pair.
static bool pipeOnly(int fd) {
    struct stat st;
    return fstat(fd, &st) == 0 && (S_ISFIFO(st.st_mode) || S_ISSOCK(st.st_mode));
}

static int execute(NSString *op, NSString *account, id keychain) {
    NSDictionary *identity = @{
        KEY(kSecClass): KEY(kSecClassGenericPassword),
        KEY(kSecAttrService): @"com.achen.agentplatform.deepseek",
        KEY(kSecAttrAccount): account
    };
    NSMutableDictionary *query = [identity mutableCopy];
    query[KEY(kSecMatchSearchList)] = @[keychain];
    OSStatus status;
    if ([op isEqual:@"store"]) {
        if (!pipeOnly(STDIN_FILENO)) return invalid;
        NSData *value = [[NSFileHandle fileHandleWithStandardInput] readDataToEndOfFile];
        if (value.length < 12 || value.length > 258) return invalid;
        NSMutableDictionary *fields = [identity mutableCopy];
        fields[KEY(kSecUseKeychain)] = keychain;
        fields[KEY(kSecAttrLabel)] = @"Achen AgentPlatform · DeepSeek";
        fields[KEY(kSecValueData)] = value;
        status = SecItemAdd((__bridge CFDictionaryRef)fields, NULL);
        if (status == errSecDuplicateItem) {
            NSDictionary *update = @{KEY(kSecValueData): value};
            status = SecItemUpdate((__bridge CFDictionaryRef)query, (__bridge CFDictionaryRef)update);
        }
    } else if ([op isEqual:@"forget"]) {
        status = SecItemDelete((__bridge CFDictionaryRef)query);
    } else if ([op isEqual:@"exists"]) {
        // No kSecReturnData on capability checks. Never request the password here.
        status = SecItemCopyMatching((__bridge CFDictionaryRef)query, NULL);
    } else if ([op isEqual:@"read"]) {
        if (!pipeOnly(STDOUT_FILENO)) return invalid;
        query[KEY(kSecReturnData)] = @YES;
        query[KEY(kSecMatchLimit)] = KEY(kSecMatchLimitOne);
        CFTypeRef result = NULL;
        status = SecItemCopyMatching((__bridge CFDictionaryRef)query, &result);
        if (status == errSecSuccess) {
            NSData *value = CFBridgingRelease(result);
            if (![value isKindOfClass:[NSData class]] || value.length > 258) return invalid;
            [[NSFileHandle fileHandleWithStandardOutput] writeData:value];
        }
    } else return invalid;
    if (status == errSecItemNotFound) return missing;
    return status == errSecSuccess ? 0 : unavailable;
}

int main(int argc, const char **argv) {
    @autoreleasepool {
        if (argc != 3 || strlen(argv[2]) != 64 || strspn(argv[2], "0123456789abcdef") != 64) return invalid;
        // A standalone CLI has no provisioning profile for data protection keychain groups.
        // Refuse locked keychains and suppress prompts in this short-lived helper only.
#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wdeprecated-declarations"
        SecKeychainRef userKeychain = NULL;
        SecKeychainStatus state = 0;
        if (SecKeychainSetUserInteractionAllowed(false) != errSecSuccess ||
            SecKeychainCopyDomainDefault(kSecPreferencesDomainUser, &userKeychain) != errSecSuccess ||
            SecKeychainGetStatus(userKeychain, &state) != errSecSuccess || !(state & kSecUnlockStateStatus)) return unavailable;
#pragma clang diagnostic pop
        return execute([NSString stringWithUTF8String:argv[1]], [NSString stringWithUTF8String:argv[2]],
                       CFBridgingRelease(userKeychain));
    }
}
