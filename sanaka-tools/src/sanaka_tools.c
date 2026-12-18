/*
 * sanaka-tools
 * Win32 clipboard bridge client for Windows 2000 through Windows 11+
 * C89 / Win32 API only
 */

#define _WIN32_WINNT 0x0500
#define WINVER 0x0500

#include <winsock2.h>
#include <ws2tcpip.h>
#include <windows.h>
#include <shellapi.h>
#include <iphlpapi.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#pragma comment(lib, "ws2_32.lib")
#pragma comment(lib, "iphlpapi.lib")
#pragma comment(lib, "shell32.lib")

#define SANAKA_PROTOCOL_VERSION 1
#define SANAKA_BOOTSTRAP_PORT 7935
#define SANAKA_MAX_TEXT_BYTES (1024 * 1024 + 1)
#define SANAKA_JSON_BUFFER 4096
#define SANAKA_HEARTBEAT_INTERVAL_MS 5000

typedef struct SanakaConfigTag {
  char host[64];
  int bootstrap_port;
  int port;
  char session_id[128];
  char machine_mac[32];
  int protocol_version;
} SanakaConfig;

typedef struct SanakaStateTag {
  SOCKET socket_fd;
  int connected;
  DWORD last_heartbeat_tick;
  char last_local_hash[16];
  char current_mac[32];
  SanakaConfig config;
} SanakaState;

static SanakaState g_state;


static void sanaka_zero_memory(void *ptr, size_t size) {
  unsigned char *cursor = (unsigned char *) ptr;
  size_t index;
  for (index = 0; index < size; ++index) {
    cursor[index] = 0;
  }
}

static void sanaka_copy_string(char *dest, size_t dest_size, const char *src) {
  size_t index = 0;
  if (dest == NULL || dest_size == 0) {
    return;
  }
  if (src == NULL) {
    dest[0] = '\0';
    return;
  }
  while (src[index] != '\0' && index + 1 < dest_size) {
    dest[index] = src[index];
    ++index;
  }
  dest[index] = '\0';
}


static void sanaka_normalize_newlines_to_lf(char *text) {
  size_t read_index = 0;
  size_t write_index = 0;
  if (text == NULL) {
    return;
  }
  while (text[read_index] != '\0') {
    if (text[read_index] == '\r') {
      text[write_index++] = '\n';
      if (text[read_index + 1] == '\n') {
        ++read_index;
      }
    } else {
      text[write_index++] = text[read_index];
    }
    ++read_index;
  }
  text[write_index] = '\0';
}

static int sanaka_normalize_newlines_to_crlf(const char *source, char *dest, size_t dest_size) {
  size_t read_index = 0;
  size_t write_index = 0;
  if (source == NULL || dest == NULL || dest_size == 0) {
    return 0;
  }
  while (source[read_index] != '\0') {
    if (source[read_index] == '\r') {
      if (write_index + 2 >= dest_size) {
        return 0;
      }
      dest[write_index++] = '\r';
      dest[write_index++] = '\n';
      if (source[read_index + 1] == '\n') {
        ++read_index;
      }
    } else if (source[read_index] == '\n') {
      if (write_index + 2 >= dest_size) {
        return 0;
      }
      dest[write_index++] = '\r';
      dest[write_index++] = '\n';
    } else {
      if (write_index + 1 >= dest_size) {
        return 0;
      }
      dest[write_index++] = source[read_index];
    }
    ++read_index;
  }
  dest[write_index] = '\0';
  return 1;
}

static int sanaka_utf16_to_utf8(const WCHAR *wide_text, char *buffer, size_t buffer_size) {
  int result;
  if (wide_text == NULL || buffer == NULL || buffer_size == 0) {
    return 0;
  }
  result = WideCharToMultiByte(CP_UTF8, 0, wide_text, -1, buffer, (int) buffer_size, NULL, NULL);
  return result > 0;
}

static int sanaka_ansi_to_utf8(const char *ansi_text, char *buffer, size_t buffer_size) {
  int wide_length;
  WCHAR *wide_buffer = NULL;
  int ok = 0;

  if (ansi_text == NULL || buffer == NULL || buffer_size == 0) {
    return 0;
  }

  wide_length = MultiByteToWideChar(CP_ACP, 0, ansi_text, -1, NULL, 0);
  if (wide_length <= 0) {
    return 0;
  }

  wide_buffer = (WCHAR *) malloc((size_t) wide_length * sizeof(WCHAR));
  if (wide_buffer == NULL) {
    return 0;
  }

  if (MultiByteToWideChar(CP_ACP, 0, ansi_text, -1, wide_buffer, wide_length) > 0) {
    ok = sanaka_utf16_to_utf8(wide_buffer, buffer, buffer_size);
  }

  free(wide_buffer);
  return ok;
}

static int sanaka_utf8_to_utf16(const char *utf8_text, WCHAR *wide_buffer, int wide_capacity) {
  int result;
  if (utf8_text == NULL || wide_buffer == NULL || wide_capacity <= 0) {
    return 0;
  }
  result = MultiByteToWideChar(CP_UTF8, 0, utf8_text, -1, wide_buffer, wide_capacity);
  return result > 0;
}

static int sanaka_utf8_to_ansi(const char *utf8_text, char *ansi_buffer, size_t ansi_capacity) {
  int wide_length;
  WCHAR *wide_buffer = NULL;
  int result;
  int ok = 0;

  if (utf8_text == NULL || ansi_buffer == NULL || ansi_capacity == 0) {
    return 0;
  }

  wide_length = MultiByteToWideChar(CP_UTF8, 0, utf8_text, -1, NULL, 0);
  if (wide_length <= 0) {
    return 0;
  }

  wide_buffer = (WCHAR *) malloc((size_t) wide_length * sizeof(WCHAR));
  if (wide_buffer == NULL) {
    return 0;
  }

  if (MultiByteToWideChar(CP_UTF8, 0, utf8_text, -1, wide_buffer, wide_length) > 0) {
    result = WideCharToMultiByte(CP_ACP, 0, wide_buffer, -1, ansi_buffer, (int) ansi_capacity, "?", NULL);
    ok = result > 0;
  }

  free(wide_buffer);
  return ok;
}

static void sanaka_hash_text(const char *text, char output[16]) {
  unsigned long hash = 2166136261u;
  const unsigned char *cursor = (const unsigned char *) (text != NULL ? text : "");
  while (*cursor != 0) {
    hash ^= (unsigned long) (*cursor);
    hash *= 16777619u;
    ++cursor;
  }
  sprintf(output, "%08lx", hash);
}


static int sanaka_load_default_config(SanakaConfig *config) {
  if (config == NULL) {
    return 0;
  }
  sanaka_copy_string(config->host, sizeof(config->host), "10.0.2.2");
  config->bootstrap_port = SANAKA_BOOTSTRAP_PORT;
  config->port = 0;
  sanaka_copy_string(config->session_id, sizeof(config->session_id), "");
  sanaka_copy_string(config->machine_mac, sizeof(config->machine_mac), "");
  config->protocol_version = SANAKA_PROTOCOL_VERSION;
  return 1;
}


static int sanaka_escape_json_string(const char *source, char *dest, size_t dest_size) {
  size_t read_index = 0;
  size_t write_index = 0;
  if (source == NULL || dest == NULL || dest_size == 0) {
    return 0;
  }

  while (source[read_index] != '\0') {
    unsigned char ch = (unsigned char) source[read_index];
    if (ch == '\\' || ch == '"') {
      if (write_index + 2 >= dest_size) {
        return 0;
      }
      dest[write_index++] = '\\';
      dest[write_index++] = (char) ch;
    } else if (ch == '\r') {
      if (write_index + 2 >= dest_size) {
        return 0;
      }
      dest[write_index++] = '\\';
      dest[write_index++] = 'r';
    } else if (ch == '\n') {
      if (write_index + 2 >= dest_size) {
        return 0;
      }
      dest[write_index++] = '\\';
      dest[write_index++] = 'n';
    } else if (ch == '\t') {
      if (write_index + 2 >= dest_size) {
        return 0;
      }
      dest[write_index++] = '\\';
      dest[write_index++] = 't';
    } else {
      if (write_index + 1 >= dest_size) {
        return 0;
      }
      dest[write_index++] = (char) ch;
    }
    ++read_index;
  }

  dest[write_index] = '\0';
  return 1;
}



static int sanaka_detect_machine_mac(char *buffer, size_t buffer_size) {
  ULONG size = 0;
  IP_ADAPTER_INFO *adapter_info = NULL;
  IP_ADAPTER_INFO *adapter = NULL;
  DWORD result;

  if (buffer == NULL || buffer_size < 18) {
    return 0;
  }

  buffer[0] = '\0';
  result = GetAdaptersInfo(NULL, &size);
  if (result != ERROR_BUFFER_OVERFLOW || size == 0) {
    return 0;
  }

  adapter_info = (IP_ADAPTER_INFO *) malloc(size);
  if (adapter_info == NULL) {
    return 0;
  }

  result = GetAdaptersInfo(adapter_info, &size);
  if (result != ERROR_SUCCESS) {
    free(adapter_info);
    return 0;
  }

  adapter = adapter_info;
  while (adapter != NULL) {
    if (adapter->AddressLength == 6 && adapter->Type == MIB_IF_TYPE_ETHERNET && adapter->IpAddressList.IpAddress.String[0] != '\0') {
      sprintf(
        buffer,
        "%02x:%02x:%02x:%02x:%02x:%02x",
        adapter->Address[0],
        adapter->Address[1],
        adapter->Address[2],
        adapter->Address[3],
        adapter->Address[4],
        adapter->Address[5]
      );
      free(adapter_info);
      return 1;
    }
    adapter = adapter->Next;
  }

  free(adapter_info);
  return 0;
}

static int sanaka_send_all(SOCKET socket_fd, const char *buffer, int length) {
  int offset = 0;
  int sent = 0;
  if (buffer == NULL || length <= 0) {
    return 0;
  }

  while (offset < length) {
    sent = send(socket_fd, buffer + offset, length - offset, 0);
    if (sent <= 0) {
      return 0;
    }
    offset += sent;
  }

  return 1;
}

static int sanaka_connect_socket(const char *host, int port) {
  struct sockaddr_in address;
  SOCKET socket_fd;

  if (host == NULL || port <= 0) {
    return INVALID_SOCKET;
  }

  socket_fd = socket(AF_INET, SOCK_STREAM, IPPROTO_TCP);
  if (socket_fd == INVALID_SOCKET) {
    return INVALID_SOCKET;
  }

  sanaka_zero_memory(&address, sizeof(address));
  address.sin_family = AF_INET;
  address.sin_port = htons((u_short) port);
  address.sin_addr.s_addr = inet_addr(host);

  if (connect(socket_fd, (struct sockaddr *) &address, sizeof(address)) == SOCKET_ERROR) {
    closesocket(socket_fd);
    return INVALID_SOCKET;
  }

  {
    int timeout = 5000;
    setsockopt(socket_fd, SOL_SOCKET, SO_RCVTIMEO, (const char *)&timeout, sizeof(timeout));
    setsockopt(socket_fd, SOL_SOCKET, SO_SNDTIMEO, (const char *)&timeout, sizeof(timeout));
  }
  return socket_fd;
}

static int sanaka_extract_json_string(const char *json, const char *key, char *out, size_t out_size) {
  char pattern[64];
  const char *start = NULL;
  const char *cursor = NULL;
  size_t out_index = 0;
  if (json == NULL || key == NULL || out == NULL || out_size == 0) {
    return 0;
  }

  sprintf(pattern, "\"%s\":\"", key);
  start = strstr(json, pattern);
  if (start == NULL) {
    return 0;
  }
  start += strlen(pattern);
  cursor = start;

  while (*cursor != '\0' && *cursor != '"') {
    if (*cursor == '\\') {
      cursor++;
      if (*cursor == '\0') {
        return 0;
      }
      if (out_index + 1 >= out_size) {
        return 0;
      }
      if (*cursor == 'n') {
        out[out_index++] = '\n';
      } else if (*cursor == 'r') {
        out[out_index++] = '\r';
      } else if (*cursor == 't') {
        out[out_index++] = '\t';
      } else if (*cursor == '"' || *cursor == '\\' || *cursor == '/') {
        out[out_index++] = *cursor;
      } else {
        return 0;
      }
      cursor++;
      continue;
    }

    if (out_index + 1 >= out_size) {
      return 0;
    }
    out[out_index++] = *cursor++;
  }

  if (*cursor != '"') {
    return 0;
  }

  out[out_index] = '\0';
  return 1;
}

static int sanaka_extract_json_int(const char *json, const char *key, int *value) {
  char pattern[64];
  char *start = NULL;
  if (json == NULL || key == NULL || value == NULL) {
    return 0;
  }

  sprintf(pattern, "\"%s\":", key);
  start = strstr((char *) json, pattern);
  if (start == NULL) {
    return 0;
  }
  start += strlen(pattern);
  *value = atoi(start);
  return 1;
}

static int sanaka_read_line(SOCKET socket_fd, char *buffer, int buffer_size) {
  int received;
  int total = 0;
  char ch;

  if (buffer == NULL || buffer_size <= 1) {
    return 0;
  }

  while (total < buffer_size - 1) {
    received = recv(socket_fd, &ch, 1, 0);
    if (received <= 0) {
      return 0;
    }
    if (ch == '\n') {
      break;
    }
    buffer[total++] = ch;
  }

  buffer[total] = '\0';
  return total > 0;
}

static int sanaka_bootstrap(SanakaState *state) {
  SOCKET bootstrap_socket;
  char escaped_mac[64];
  char payload[256];
  char response[SANAKA_JSON_BUFFER];
  int response_port;

  if (state == NULL) {
    return 0;
  }

  if (!sanaka_detect_machine_mac(state->current_mac, sizeof(state->current_mac))) {
    return 0;
  }

  if (!sanaka_escape_json_string(state->current_mac, escaped_mac, sizeof(escaped_mac))) {
    return 0;
  }

  bootstrap_socket = sanaka_connect_socket(state->config.host, state->config.bootstrap_port);
  if (bootstrap_socket == INVALID_SOCKET) {
    return 0;
  }

  sprintf(
    payload,
    "{\"type\":\"bootstrap_request\",\"protocolVersion\":%d,\"machineMac\":\"%s\"}\n",
    state->config.protocol_version,
    escaped_mac
  );

  if (!sanaka_send_all(bootstrap_socket, payload, (int) strlen(payload))) {
    closesocket(bootstrap_socket);
    return 0;
  }

  if (!sanaka_read_line(bootstrap_socket, response, sizeof(response))) {
    closesocket(bootstrap_socket);
    return 0;
  }
  closesocket(bootstrap_socket);

  if (strstr(response, "\"type\":\"bootstrap_ack\"") == NULL) {
    return 0;
  }

  if (!sanaka_extract_json_string(response, "sessionId", state->config.session_id, sizeof(state->config.session_id))) {
    return 0;
  }
  if (!sanaka_extract_json_int(response, "port", &response_port)) {
    return 0;
  }

  state->config.port = response_port;
  return 1;
}

static int sanaka_send_hello(SOCKET socket_fd, const SanakaConfig *config) {
  char payload[512];
  int written;

  if (config == NULL) {
    return 0;
  }

  sprintf(
    payload,
    "{\"type\":\"hello\",\"protocolVersion\":%d,\"sessionId\":\"%s\",\"clientName\":\"sanaka_clipboard\",\"clientOs\":\"windows\"}\n",
    config->protocol_version,
    config->session_id
  );

  written = send(socket_fd, payload, (int) strlen(payload), 0);
  return written > 0;
}

static int sanaka_connect_bridge(SanakaState *state) {
  SOCKET socket_fd;

  if (state == NULL || state->config.port <= 0 || state->config.session_id[0] == '\0') {
    return 0;
  }

  socket_fd = sanaka_connect_socket(state->config.host, state->config.port);
  if (socket_fd == INVALID_SOCKET) {
    return 0;
  }

  state->socket_fd = socket_fd;
  state->connected = 1;
  state->last_heartbeat_tick = GetTickCount();
  if (!sanaka_send_hello(socket_fd, &state->config)) {
    closesocket(socket_fd);
    state->socket_fd = INVALID_SOCKET;
    state->connected = 0;
    return 0;
  }

  return 1;
}

static void sanaka_disconnect(SanakaState *state) {
  if (state == NULL) {
    return;
  }
  if (state->connected && state->socket_fd != INVALID_SOCKET) {
    closesocket(state->socket_fd);
  }
  state->socket_fd = INVALID_SOCKET;
  state->connected = 0;
  state->config.port = 0;
  state->config.session_id[0] = '\0';
}

static int sanaka_read_clipboard_text(char *buffer, size_t buffer_size) {
  HANDLE handle = NULL;
  WCHAR *wide_text = NULL;
  char *ansi_text = NULL;
  int result = 0;

  if (buffer == NULL || buffer_size == 0) {
    return 0;
  }

  buffer[0] = '\0';

  if (!OpenClipboard(NULL)) {
    return 0;
  }

  handle = GetClipboardData(CF_UNICODETEXT);
  if (handle != NULL) {
    wide_text = (WCHAR *) GlobalLock(handle);
    if (wide_text != NULL) {
      result = sanaka_utf16_to_utf8(wide_text, buffer, buffer_size);
      GlobalUnlock(handle);
    }
  }

  if (!result) {
    handle = GetClipboardData(CF_TEXT);
    if (handle != NULL) {
      ansi_text = (char *) GlobalLock(handle);
      if (ansi_text != NULL) {
        result = sanaka_ansi_to_utf8(ansi_text, buffer, buffer_size);
        GlobalUnlock(handle);
      }
    }
  }

  CloseClipboard();
  if (result) {
    sanaka_normalize_newlines_to_lf(buffer);
  }
  return result;
}

static int sanaka_write_clipboard_text(const char *text) {
  int wide_length;
  size_t normalized_length;
  size_t ansi_length;
  HGLOBAL memory = NULL;
  HGLOBAL ansi_memory = NULL;
  WCHAR *wide_buffer = NULL;
  char *ansi_buffer = NULL;
  char *normalized_text = NULL;
  int ok = 0;

  if (text == NULL) {
    return 0;
  }

  normalized_length = strlen(text) * 2 + 2;
  normalized_text = (char *) malloc(normalized_length);
  if (normalized_text == NULL) {
    return 0;
  }
  if (!sanaka_normalize_newlines_to_crlf(text, normalized_text, normalized_length)) {
    free(normalized_text);
    return 0;
  }

  wide_length = MultiByteToWideChar(CP_UTF8, 0, normalized_text, -1, NULL, 0);
  if (wide_length <= 0) {
    free(normalized_text);
    return 0;
  }

  memory = GlobalAlloc(GMEM_MOVEABLE, (SIZE_T) wide_length * sizeof(WCHAR));
  if (memory == NULL) {
    free(normalized_text);
    return 0;
  }

  wide_buffer = (WCHAR *) GlobalLock(memory);
  if (wide_buffer == NULL) {
    GlobalFree(memory);
    free(normalized_text);
    return 0;
  }

  if (!sanaka_utf8_to_utf16(normalized_text, wide_buffer, wide_length)) {
    GlobalUnlock(memory);
    GlobalFree(memory);
    free(normalized_text);
    return 0;
  }
  GlobalUnlock(memory);

  ansi_length = strlen(normalized_text) * 2 + 2;
  ansi_memory = GlobalAlloc(GMEM_MOVEABLE, ansi_length);
  if (ansi_memory != NULL) {
    ansi_buffer = (char *) GlobalLock(ansi_memory);
    if (ansi_buffer != NULL) {
      if (!sanaka_utf8_to_ansi(normalized_text, ansi_buffer, ansi_length)) {
        ansi_buffer[0] = '\0';
      }
      GlobalUnlock(ansi_memory);
    } else {
      GlobalFree(ansi_memory);
      ansi_memory = NULL;
    }
  }

  if (!OpenClipboard(NULL)) {
    GlobalFree(memory);
    if (ansi_memory != NULL) {
      GlobalFree(ansi_memory);
    }
    free(normalized_text);
    return 0;
  }

  EmptyClipboard();
  if (SetClipboardData(CF_UNICODETEXT, memory) == NULL) {
    free(normalized_text);
    CloseClipboard();
    GlobalFree(memory);
    if (ansi_memory != NULL) {
      GlobalFree(ansi_memory);
    }
    return 0;
  }
  memory = NULL;

  if (ansi_memory != NULL) {
    if (SetClipboardData(CF_TEXT, ansi_memory) == NULL) {
      GlobalFree(ansi_memory);
    } else {
      ansi_memory = NULL;
    }
  }

  CloseClipboard();
  ok = 1;

  if (memory != NULL) {
    GlobalFree(memory);
  }
  if (ansi_memory != NULL) {
    GlobalFree(ansi_memory);
  }
  if (normalized_text != NULL) {
    free(normalized_text);
  }
  return ok;
}

static void sanaka_send_clipboard_if_changed(SanakaState *state) {
  char *text_buffer = NULL;
  char *escaped_text = NULL;
  char hash[16];
  const char *payload_prefix = "{\"type\":\"clipboard_push\",\"source\":\"guest\",\"hash\":\"";
  const char *payload_middle = "\",\"text\":\"";
  const char *payload_suffix = "\"}\n";

  if (state == NULL || !state->connected) {
    return;
  }

  text_buffer = (char *) malloc(SANAKA_MAX_TEXT_BYTES);
  escaped_text = (char *) malloc(2 * SANAKA_MAX_TEXT_BYTES);
  if (text_buffer == NULL || escaped_text == NULL) {
    if (text_buffer != NULL) {
      free(text_buffer);
    }
    if (escaped_text != NULL) {
      free(escaped_text);
    }
    return;
  }

  if (!sanaka_read_clipboard_text(text_buffer, SANAKA_MAX_TEXT_BYTES)) {
    free(text_buffer);
    free(escaped_text);
    return;
  }

  sanaka_hash_text(text_buffer, hash);
  if (strcmp(hash, state->last_local_hash) == 0) {
    free(text_buffer);
    free(escaped_text);
    return;
  }
  sanaka_copy_string(state->last_local_hash, sizeof(state->last_local_hash), hash);

  if (!sanaka_escape_json_string(text_buffer, escaped_text, 2 * SANAKA_MAX_TEXT_BYTES)) {
    free(text_buffer);
    free(escaped_text);
    return;
  }

  sanaka_send_all(state->socket_fd, payload_prefix, (int) strlen(payload_prefix));
  sanaka_send_all(state->socket_fd, hash, (int) strlen(hash));
  sanaka_send_all(state->socket_fd, payload_middle, (int) strlen(payload_middle));
  sanaka_send_all(state->socket_fd, escaped_text, (int) strlen(escaped_text));
  sanaka_send_all(state->socket_fd, payload_suffix, (int) strlen(payload_suffix));
  free(text_buffer);
  free(escaped_text);
}

static void sanaka_send_heartbeat_if_needed(SanakaState *state, DWORD now_tick) {
  const char *heartbeat = "{\"type\":\"heartbeat\"}\n";
  if (state == NULL || !state->connected) {
    return;
  }
  if (now_tick - state->last_heartbeat_tick < SANAKA_HEARTBEAT_INTERVAL_MS) {
    return;
  }
  send(state->socket_fd, heartbeat, (int) strlen(heartbeat), 0);
  state->last_heartbeat_tick = now_tick;
}

// TCP packets can contain partial or multiple JSON records. Keep the tray on
// the UI thread even when the guest has no DHCP lease or the host is paused.
volatile LONG clipboardOnline;
DWORD WINAPI ClipboardWorker(void *stop) {
  static char line[SANAKA_MAX_TEXT_BYTES * 2 + 1024];
  static char text[SANAKA_MAX_TEXT_BYTES];
  size_t used = 0;
  DWORD change = GetClipboardSequenceNumber();
  sanaka_load_default_config(&g_state.config);
  g_state.socket_fd = INVALID_SOCKET;
  while (WaitForSingleObject(stop, 0) == WAIT_TIMEOUT) {
    fd_set readable;
    struct timeval wait = {0, 100000};
    int n;
    if (!g_state.connected) {
      InterlockedExchange(&clipboardOnline, 0);
      used = 0;
      if (!sanaka_bootstrap(&g_state) || !sanaka_connect_bridge(&g_state)) {
        WaitForSingleObject(stop, 2500);
        continue;
      }
      change = GetClipboardSequenceNumber();
    }
    FD_ZERO(&readable);
    FD_SET(g_state.socket_fd, &readable);
    n = select(0, &readable, NULL, NULL, &wait);
    if (n < 0) { sanaka_disconnect(&g_state); continue; }
    if (n > 0) {
      char *end;
      n = recv(g_state.socket_fd, line + used, sizeof(line)-1-used, 0);
      if (n <= 0) { sanaka_disconnect(&g_state); continue; }
      used += n;
      line[used] = 0;
      while ((end = strchr(line, '\n')) != NULL) {
        *end++ = 0;
        if (strstr(line, "\"type\":\"hello_ack\"")) InterlockedExchange(&clipboardOnline, 1);
        if (strstr(line, "\"type\":\"clipboard_push\"") && sanaka_extract_json_string(line,"text",text,sizeof(text)) && sanaka_write_clipboard_text(text)) {
          sanaka_hash_text(text,g_state.last_local_hash);
          change = GetClipboardSequenceNumber();
        }
        used -= end-line;
        memmove(line,end,used+1);
      }
    }
    if (clipboardOnline && change != GetClipboardSequenceNumber()) {
      change = GetClipboardSequenceNumber();
      sanaka_send_clipboard_if_changed(&g_state);
    }
    sanaka_send_heartbeat_if_needed(&g_state, GetTickCount());
  }
  sanaka_disconnect(&g_state);
  return 0;
}
