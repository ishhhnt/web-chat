// Wait for Firebase to be initialized
document.addEventListener('DOMContentLoaded', () => {
  // Wait for Firebase to be available
  const initApp = () => {
    if (!window.db || !window.firebaseFunctions) {
      setTimeout(initApp, 100);
      return;
    }
    
    const {
      collection,
      addDoc,
      query,
      orderBy,
      onSnapshot,
      doc,
      updateDoc,
      deleteDoc,
      serverTimestamp,
      setDoc,
      ref,
      uploadBytes,
      getDownloadURL
    } = window.firebaseFunctions;

    const db = window.db;
    const storage = window.storage;

    // User Management
    class UserManager {
      constructor() {
        this.userId = this.getOrCreateUserId();
        this.username = this.getOrCreateUsername();
        this.profilePhoto = '';
        this.init();
      }

      async init() {
        await this.getProfilePhoto();
        this.initUserPresence();
        this.updateHeader();
      }

      getOrCreateUserId() {
        let userId = localStorage.getItem('userId');
        if (!userId) {
          userId = 'user_' + Date.now() + '_' + Math.random().toString(36).substr(2, 9);
          localStorage.setItem('userId', userId);
        }
        return userId;
      }

      getOrCreateUsername() {
        let username = localStorage.getItem('username');
        if (!username) {
          username = 'User_' + Math.random().toString(36).substr(2, 6);
          localStorage.setItem('username', username);
        }
        return username;
      }

      async getProfilePhoto() {
        const photoUrl = localStorage.getItem('profilePhotoUrl') || '';
        if (photoUrl) {
          this.profilePhoto = photoUrl;
        }
        return this.profilePhoto;
      }

      async updateProfilePhoto(photoFile) {
        try {
          // Upload to Firebase Storage in profile folder
          const fileName = `${this.userId}.png`;
          const storageRef = ref(storage, `profile/${fileName}`);
          
          await uploadBytes(storageRef, photoFile);
          const downloadURL = await getDownloadURL(storageRef);
          
          this.profilePhoto = downloadURL;
          localStorage.setItem('profilePhotoUrl', downloadURL);
          this.updateHeader();
          
          // Update all user's messages with new photo
          await this.updateUserMessages();
          await this.updateUserPresence();
          return true;
        } catch (error) {
          console.error('Error uploading profile photo:', error);
          alert('Failed to upload profile photo. Please try again.');
          return false;
        }
      }

      updateUsername(newUsername) {
        if (newUsername && newUsername.trim()) {
          this.username = newUsername.trim();
          localStorage.setItem('username', this.username);
          this.updateHeader();
          // Update all user's messages with new username
          this.updateUserMessages();
          return true;
        }
        return false;
      }

      updateHeader() {
        const headerUsername = document.getElementById('headerUsername');
        const headerProfileImg = document.getElementById('headerProfileImg');
        const headerProfilePhoto = document.getElementById('headerProfilePhoto');
        
        if (headerUsername) {
          headerUsername.textContent = '@' + this.username;
        }
        
        if (headerProfileImg && this.profilePhoto) {
          headerProfileImg.src = this.profilePhoto;
          headerProfileImg.style.display = 'block';
          headerProfilePhoto.setAttribute('data-initial', this.username.charAt(0).toUpperCase());
        } else if (headerProfilePhoto) {
          headerProfilePhoto.setAttribute('data-initial', this.username.charAt(0).toUpperCase());
        }
      }

      getInitial(username) {
        return username ? username.charAt(0).toUpperCase() : '?';
      }

      async updateUserMessages() {
        const messagesRef = collection(db, 'messages');
        const q = query(messagesRef);
        const snapshot = await new Promise((resolve) => {
          const unsubscribe = onSnapshot(q, (snapshot) => {
            unsubscribe();
            resolve(snapshot);
          });
        });

        snapshot.forEach(async (messageDoc) => {
          const messageData = messageDoc.data();
          if (messageData.userId === this.userId) {
            await updateDoc(doc(db, 'messages', messageDoc.id), {
              username: this.username,
              profilePhoto: this.profilePhoto
            });
          }
        });
      }

      async updateUserPresence() {
        const userPresenceRef = doc(db, 'activeUsers', this.userId);
        await setDoc(userPresenceRef, {
          userId: this.userId,
          username: this.username,
          profilePhoto: this.profilePhoto,
          lastSeen: serverTimestamp(),
          isOnline: true
        }, { merge: true });
      }

      initUserPresence() {
        const userPresenceRef = doc(db, 'activeUsers', this.userId);
        
        // Set user as online
        setDoc(userPresenceRef, {
          userId: this.userId,
          username: this.username,
          profilePhoto: this.profilePhoto,
          lastSeen: serverTimestamp(),
          isOnline: true
        });

        // Update on window focus/blur
        window.addEventListener('focus', () => {
          setDoc(userPresenceRef, {
            userId: this.userId,
            username: this.username,
            profilePhoto: this.profilePhoto,
            lastSeen: serverTimestamp(),
            isOnline: true
          }, { merge: true });
        });

        window.addEventListener('blur', () => {
          setDoc(userPresenceRef, {
            isOnline: false,
            lastSeen: serverTimestamp()
          }, { merge: true });
        });

        // Periodic update to keep user online
        setInterval(() => {
          if (document.hasFocus()) {
            setDoc(userPresenceRef, {
              userId: this.userId,
              username: this.username,
              profilePhoto: this.profilePhoto,
              lastSeen: serverTimestamp(),
              isOnline: true
            }, { merge: true });
          }
        }, 30000); // Update every 30 seconds

        // Mark as offline when page unloads
        window.addEventListener('beforeunload', () => {
          setDoc(userPresenceRef, {
            isOnline: false,
            lastSeen: serverTimestamp()
          }, { merge: true });
        });
      }
    }

    // Chat Manager
    class ChatManager {
      constructor(userManager) {
        this.userManager = userManager;
        this.messagesContainer = document.getElementById('messagesContainer');
        this.messageInput = document.getElementById('messageInput');
        this.sendBtn = document.getElementById('sendBtn');
        this.editingMessageId = null;
        this.reactions = ['❤️', '😂', '👍', '😢', '🔥'];
        this.lastMessageTime = 0;
        this.spamDelay = 2000; // 2 seconds
        this.typingTimeout = null;
        this.lastDate = null;
        this.userColors = new Map();
        this.init();
      }

      init() {
        this.sendBtn.addEventListener('click', () => this.sendMessage());
        this.messageInput.addEventListener('keypress', (e) => {
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            this.sendMessage();
          } else {
            this.handleTyping();
          }
        });
        this.messageInput.addEventListener('input', () => this.handleTyping());
        this.loadMessages();
        this.initConnectionStatus();
      }

      initConnectionStatus() {
        const statusEl = document.getElementById('connectionStatus');
        if (!statusEl) return;

        // Check connection
        const checkConnection = () => {
          if (navigator.onLine) {
            statusEl.textContent = '🔗 Connected';
            statusEl.className = 'connection-status connected';
          } else {
            statusEl.textContent = '⚠️ Offline';
            statusEl.className = 'connection-status offline';
          }
        };

        window.addEventListener('online', checkConnection);
        window.addEventListener('offline', checkConnection);
        checkConnection();
      }

      handleTyping() {
        const typingRef = doc(db, 'typing', this.userManager.userId);
        setDoc(typingRef, {
          userId: this.userManager.userId,
          username: this.userManager.username,
          isTyping: true,
          timestamp: serverTimestamp()
        }, { merge: true });

        clearTimeout(this.typingTimeout);
        this.typingTimeout = setTimeout(() => {
          setDoc(typingRef, {
            isTyping: false
          }, { merge: true });
        }, 3000);
      }

      async sendMessage() {
        const text = this.messageInput.value.trim();
        if (!text) return;

        // Anti-spam check
        const now = Date.now();
        if (now - this.lastMessageTime < this.spamDelay) {
          const remaining = Math.ceil((this.spamDelay - (now - this.lastMessageTime)) / 1000);
          alert(`Please wait ${remaining} second(s) before sending another message.`);
          return;
        }

        if (this.editingMessageId) {
          await this.updateMessage(this.editingMessageId, text);
          this.editingMessageId = null;
          this.messageInput.value = '';
          this.sendBtn.textContent = '➤';
          this.lastMessageTime = now;
          return;
        }

        try {
          // Stop typing indicator
          const typingRef = doc(db, 'typing', this.userManager.userId);
          setDoc(typingRef, { isTyping: false }, { merge: true });

          // Get user color
          const userColor = this.getUserColor(this.userManager.userId);

          await addDoc(collection(db, 'messages'), {
            text: text,
            userId: this.userManager.userId,
            username: this.userManager.username,
            profilePhoto: this.userManager.profilePhoto,
            timestamp: serverTimestamp(),
            reactions: {},
            edited: false,
            readBy: [],
            userColor: userColor
          });
          this.messageInput.value = '';
          this.lastMessageTime = now;
          this.scrollToBottom();
        } catch (error) {
          console.error('Error sending message:', error);
          alert('Failed to send message. Please try again.');
        }
      }

      getUserColor(userId) {
        if (!this.userColors.has(userId)) {
          const colors = [1, 2, 3, 4, 5, 6, 7, 8];
          const colorIndex = this.userColors.size % colors.length;
          this.userColors.set(userId, colors[colorIndex]);
        }
        return this.userColors.get(userId);
      }

      async updateMessage(messageId, newText) {
        try {
          const messageRef = doc(db, 'messages', messageId);
          await updateDoc(messageRef, {
            text: newText,
            edited: true,
            editedAt: serverTimestamp()
          });
        } catch (error) {
          console.error('Error updating message:', error);
          alert('Failed to update message. Please try again.');
        }
      }

      async deleteMessage(messageId) {
        if (!confirm('Are you sure you want to delete this message?')) return;
        
        try {
          await deleteDoc(doc(db, 'messages', messageId));
        } catch (error) {
          console.error('Error deleting message:', error);
          alert('Failed to delete message. Please try again.');
        }
      }

      async toggleReaction(messageId, reaction) {
        try {
          const messageRef = doc(db, 'messages', messageId);
          const messageDoc = await messageRef.get();
          const messageData = messageDoc.data();
          const reactions = messageData.reactions || {};
          
          if (reactions[reaction]) {
            if (reactions[reaction].includes(this.userManager.userId)) {
              // Remove reaction
              reactions[reaction] = reactions[reaction].filter(
                id => id !== this.userManager.userId
              );
              if (reactions[reaction].length === 0) {
                delete reactions[reaction];
              }
            } else {
              // Add reaction
              reactions[reaction].push(this.userManager.userId);
            }
          } else {
            // Create new reaction
            reactions[reaction] = [this.userManager.userId];
          }

          await updateDoc(messageRef, { reactions });
        } catch (error) {
          console.error('Error toggling reaction:', error);
        }
      }

      loadMessages() {
        const messagesRef = collection(db, 'messages');
        const q = query(messagesRef, orderBy('timestamp', 'asc'));

        onSnapshot(q, (snapshot) => {
          this.messagesContainer.innerHTML = '';
          this.lastDate = null;
          snapshot.forEach((doc) => {
            this.renderMessage(doc.id, doc.data());
          });
          this.scrollToBottom();
          this.hideLoadingScreen();
        });

        // Load typing indicators
        this.loadTypingIndicators();
      }

      loadTypingIndicators() {
        const typingRef = collection(db, 'typing');
        onSnapshot(typingRef, (snapshot) => {
          const typingUsers = [];
          snapshot.forEach((doc) => {
            const data = doc.data();
            if (data.isTyping && data.userId !== this.userManager.userId) {
              typingUsers.push(data.username || 'Someone');
            }
          });

          const typingEl = document.getElementById('typingIndicator');
          if (typingEl) {
            if (typingUsers.length > 0) {
              typingEl.textContent = `${typingUsers[0]} is typing...`;
              typingEl.style.display = 'block';
            } else {
              typingEl.style.display = 'none';
            }
          }
        });
      }

      hideLoadingScreen() {
        const loadingScreen = document.getElementById('loadingScreen');
        if (loadingScreen) {
          setTimeout(() => {
            loadingScreen.classList.add('hidden');
          }, 500);
        }
      }

      renderMessage(messageId, messageData) {
        const messageDiv = document.createElement('div');
        messageDiv.className = 'message';
        messageDiv.id = `message-${messageId}`;

        const isOwnMessage = messageData.userId === this.userManager.userId;
        if (isOwnMessage) {
          messageDiv.classList.add('own-message');
        } else {
          messageDiv.classList.add('other-message');
        }

        const timestamp = messageData.timestamp?.toDate 
          ? messageData.timestamp.toDate() 
          : new Date();
        const timeStr = this.formatTime(timestamp);

        const username = messageData.username || 'Anonymous';
        const profilePhoto = messageData.profilePhoto || '';
        const initial = this.userManager.getInitial(username);

        // Get existing reactions (only show reactions that have been added)
        const existingReactions = [];
        if (messageData.reactions) {
          Object.keys(messageData.reactions).forEach(reaction => {
            const count = messageData.reactions[reaction].length;
            if (count > 0) {
              existingReactions.push({ emoji: reaction, count });
            }
          });
        }

        // Add date separator if needed
        const messageDate = new Date(timestamp.getFullYear(), timestamp.getMonth(), timestamp.getDate());
        let dateSeparator = '';
        if (!this.lastDate || this.lastDate.getTime() !== messageDate.getTime()) {
          const dateStr = this.formatDateSeparator(timestamp);
          dateSeparator = `<div class="date-separator"><span class="date-separator-text">${dateStr}</span></div>`;
          this.lastDate = messageDate;
        }

        // Get user color
        const userColor = messageData.userColor || this.getUserColor(messageData.userId);
        messageDiv.setAttribute('data-user-color', userColor);

        // Parse mentions and hashtags
        const parsedText = this.parseMentionsAndHashtags(messageData.text);

        // Read receipts
        const readBy = messageData.readBy || [];
        const isRead = readBy.length > 0;
        const readReceipt = isOwnMessage ? `
          <span class="read-receipt ${isRead ? 'seen' : 'sent'}">
            ${isRead ? '✓✓' : '✓'}
          </span>
        ` : '';

        messageDiv.innerHTML = `
          ${dateSeparator}
          <div class="message-profile-photo" data-initial="${initial}">
            ${profilePhoto ? `<img src="${this.escapeHtml(profilePhoto)}" alt="${this.escapeHtml(username)}">` : ''}
          </div>
          <div class="message-content-wrapper">
            <div class="message-header">
              <span class="message-username">${this.escapeHtml(username)}</span>
              <span class="message-time">${timeStr}${messageData.edited ? ' (edited)' : ''}${readReceipt}</span>
            </div>
            <div class="message-content">${parsedText}</div>
            ${isOwnMessage ? `
              <div class="message-actions">
                <button class="action-btn edit-btn" data-message-id="${messageId}">✏️ Edit</button>
                <button class="action-btn delete-btn" data-message-id="${messageId}">🗑️ Delete</button>
                <button class="action-btn copy-btn" data-message-id="${messageId}">📋 Copy</button>
              </div>
            ` : ''}
            ${existingReactions.length > 0 ? `
              <div class="reactions">
                ${existingReactions.map(reaction => `
                  <div class="reaction-item">
                    <span class="reaction-emoji">${reaction.emoji}</span>
                    <span class="reaction-count">${reaction.count}</span>
                  </div>
                `).join('')}
              </div>
            ` : ''}
          </div>
        `;

        // Update profile photo display
        const profilePhotoEl = messageDiv.querySelector('.message-profile-photo');
        if (profilePhoto) {
          const img = profilePhotoEl.querySelector('img');
          if (img) {
            img.style.display = 'block';
          }
        }

        this.messagesContainer.appendChild(messageDiv);

        // Add event listeners
        if (isOwnMessage) {
          const editBtn = messageDiv.querySelector('.edit-btn');
          const deleteBtn = messageDiv.querySelector('.delete-btn');
          const copyBtn = messageDiv.querySelector('.copy-btn');
          
          editBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            this.startEditing(messageId, messageData.text);
          });
          
          deleteBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            this.deleteMessage(messageId);
          });

          copyBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            navigator.clipboard.writeText(messageData.text).then(() => {
              alert('Message copied to clipboard!');
            });
          });
        }

        // Mark message as read
        if (!isOwnMessage) {
          this.markAsRead(messageId);
        }

        // Add click/hold for reactions (WhatsApp style)
        this.addReactionHandlers(messageDiv, messageId);
      }

      addReactionHandlers(messageDiv, messageId) {
        let longPressTimer;
        let isLongPress = false;

        const showReactionPopup = (e) => {
          const popup = document.getElementById('reactionPopup');
          if (!popup) return;

          const rect = messageDiv.getBoundingClientRect();
          const x = rect.left + rect.width / 2;
          const y = rect.top - 60;

          popup.style.left = x + 'px';
          popup.style.top = y + 'px';
          popup.style.transform = 'translateX(-50%)';
          popup.classList.add('active');
          popup.dataset.messageId = messageId;
        };

        const hideReactionPopup = () => {
          const popup = document.getElementById('reactionPopup');
          if (popup) {
            popup.classList.remove('active');
          }
        };

        // Click handler - prevent default to avoid conflicts
        messageDiv.addEventListener('click', (e) => {
          // Don't show popup if clicking on action buttons or reactions
          if (e.target.closest('.action-btn') || e.target.closest('.reaction-item')) {
            return;
          }
          
          // Stop propagation to prevent multiple triggers
          e.stopPropagation();
          
          if (!isLongPress) {
            // Single click - show popup
            showReactionPopup(e);
            setTimeout(hideReactionPopup, 5000); // Hide after 5 seconds
          }
          isLongPress = false;
        });

        // Long press handler (mobile)
        messageDiv.addEventListener('touchstart', (e) => {
          isLongPress = false;
          longPressTimer = setTimeout(() => {
            isLongPress = true;
            showReactionPopup(e);
          }, 500);
        });

        messageDiv.addEventListener('touchend', () => {
          clearTimeout(longPressTimer);
        });

        messageDiv.addEventListener('touchmove', () => {
          clearTimeout(longPressTimer);
        });

        // Mouse down/up for desktop
        messageDiv.addEventListener('mousedown', (e) => {
          isLongPress = false;
          longPressTimer = setTimeout(() => {
            isLongPress = true;
            showReactionPopup(e);
          }, 500);
        });

        messageDiv.addEventListener('mouseup', () => {
          clearTimeout(longPressTimer);
        });

        messageDiv.addEventListener('mouseleave', () => {
          clearTimeout(longPressTimer);
        });
      }

      startEditing(messageId, currentText) {
        this.editingMessageId = messageId;
        this.messageInput.value = currentText;
        this.messageInput.focus();
        this.sendBtn.textContent = '✓';
        
        // Highlight the message being edited
        const messageDiv = document.getElementById(`message-${messageId}`);
        if (messageDiv) {
          messageDiv.classList.add('editing');
        }
      }

      formatTime(date) {
        const now = new Date();
        const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
        const messageDate = new Date(date.getFullYear(), date.getMonth(), date.getDate());
        const diff = now - date;
        const minutes = Math.floor(diff / 60000);
        const hours = Math.floor(diff / 3600000);
        const days = Math.floor(diff / 86400000);

        // Format time
        const timeStr = date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

        // Today
        if (messageDate.getTime() === today.getTime()) {
          if (minutes < 1) return 'just now';
          if (minutes < 60) return `${minutes}m ago`;
          return timeStr;
        }

        // Yesterday
        const yesterday = new Date(today);
        yesterday.setDate(yesterday.getDate() - 1);
        if (messageDate.getTime() === yesterday.getTime()) {
          return `Yesterday, ${timeStr}`;
        }

        // This week
        if (days < 7) {
          const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
          return `${dayNames[date.getDay()]}, ${timeStr}`;
        }

        // Older
        return date.toLocaleDateString() + ', ' + timeStr;
      }

      formatDateSeparator(date) {
        const now = new Date();
        const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
        const messageDate = new Date(date.getFullYear(), date.getMonth(), date.getDate());
        const diff = today - messageDate;
        const days = Math.floor(diff / 86400000);

        if (days === 0) return 'Today';
        if (days === 1) return 'Yesterday';
        if (days < 7) {
          const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
          return dayNames[date.getDay()];
        }
        return date.toLocaleDateString();
      }

      parseMentionsAndHashtags(text) {
        // Parse mentions (@username) and hashtags (#topic)
        let parsed = this.escapeHtml(text);
        
        // Mentions
        parsed = parsed.replace(/@(\w+)/g, '<span class="mention">@$1</span>');
        
        // Hashtags
        parsed = parsed.replace(/#(\w+)/g, '<span class="hashtag">#$1</span>');
        
        return parsed;
      }

      escapeHtml(text) {
        const div = document.createElement('div');
        div.textContent = text;
        return div.innerHTML;
      }

      async markAsRead(messageId) {
        try {
          const messageRef = doc(db, 'messages', messageId);
          const messageDoc = await messageRef.get();
          const messageData = messageDoc.data();
          const readBy = messageData.readBy || [];
          
          if (!readBy.includes(this.userManager.userId)) {
            readBy.push(this.userManager.userId);
            await updateDoc(messageRef, { readBy });
          }
        } catch (error) {
          console.error('Error marking as read:', error);
        }
      }

      scrollToBottom() {
        setTimeout(() => {
          this.messagesContainer.scrollTop = this.messagesContainer.scrollHeight;
        }, 100);
      }
    }

    // Active Users Manager
    class ActiveUsersManager {
      constructor(userManager) {
        this.userManager = userManager;
        this.activeUsersList = document.getElementById('activeUsersList');
        this.onlineCountEl = document.getElementById('onlineCount');
        this.totalUsersCountEl = document.getElementById('totalUsersCount');
        this.init();
      }

      init() {
        this.loadActiveUsers();
      }

      loadActiveUsers() {
        const activeUsersRef = collection(db, 'activeUsers');
        
        onSnapshot(activeUsersRef, (snapshot) => {
          const activeUsers = [];
          const allUsers = new Set();
          const now = Date.now();
          
          snapshot.forEach((doc) => {
            const userData = doc.data();
            allUsers.add(userData.userId);
            
            const lastSeen = userData.lastSeen?.toDate 
              ? userData.lastSeen.toDate().getTime() 
              : now;
            const timeSinceLastSeen = now - lastSeen;
            
            // Consider user online if they've been active in the last 2 minutes
            if (userData.isOnline && timeSinceLastSeen < 120000) {
              activeUsers.push({
                userId: userData.userId,
                username: userData.username || 'Anonymous'
              });
            }
          });

          // Update counts
          if (this.onlineCountEl) {
            this.onlineCountEl.textContent = activeUsers.length;
          }
          if (this.totalUsersCountEl) {
            this.totalUsersCountEl.textContent = allUsers.size;
          }

          // Sort by username
          activeUsers.sort((a, b) => a.username.localeCompare(b.username));
          this.renderActiveUsers(activeUsers);
        });
      }

      renderActiveUsers(users) {
        if (users.length === 0) {
          this.activeUsersList.innerHTML = '<p class="loading">No active users</p>';
          return;
        }

        this.activeUsersList.innerHTML = users
          .map(user => `
            <div class="active-user">
              ${this.escapeHtml(user.username)}
            </div>
          `)
          .join('');
      }

      escapeHtml(text) {
        const div = document.createElement('div');
        div.textContent = text;
        return div.innerHTML;
      }
    }

    // Theme Manager
    class ThemeManager {
      constructor() {
        this.themeToggle = document.getElementById('themeToggle');
        this.gradientColor1 = document.getElementById('gradientColor1');
        this.gradientColor2 = document.getElementById('gradientColor2');
        this.init();
      }

      init() {
        // Load saved theme
        const savedTheme = localStorage.getItem('theme') || 'light';
        const savedColor1 = localStorage.getItem('gradientColor1') || '#667eea';
        const savedColor2 = localStorage.getItem('gradientColor2') || '#764ba2';
        const savedPreset = localStorage.getItem('themePreset') || 'default';

        document.documentElement.setAttribute('data-theme', savedTheme);
        this.themeToggle.checked = savedTheme === 'dark';
        this.gradientColor1.value = savedColor1;
        this.gradientColor2.value = savedColor2;
        this.updateGradient(savedColor1, savedColor2);

        // Theme presets
        const presets = {
          'default': ['#667eea', '#764ba2'],
          'red-orange': ['#ff6b6b', '#ffa500'],
          'blue-white': ['#4facfe', '#ffffff'],
          'green-lightgreen': ['#56ab2f', '#a8e063'],
          'pink-purple': ['#f093fb', '#f5576c'],
          'neon': ['#00f2fe', '#4facfe']
        };

        // Set active preset
        document.querySelectorAll('.preset-btn').forEach(btn => {
          if (btn.dataset.preset === savedPreset) {
            btn.classList.add('active');
          }
          btn.addEventListener('click', () => {
            const preset = btn.dataset.preset;
            const colors = presets[preset];
            if (colors) {
              this.gradientColor1.value = colors[0];
              this.gradientColor2.value = colors[1];
              this.updateGradient(colors[0], colors[1]);
              localStorage.setItem('gradientColor1', colors[0]);
              localStorage.setItem('gradientColor2', colors[1]);
              localStorage.setItem('themePreset', preset);
              document.querySelectorAll('.preset-btn').forEach(b => b.classList.remove('active'));
              btn.classList.add('active');
            }
          });
        });

        // Event listeners
        this.themeToggle.addEventListener('change', () => {
          const theme = this.themeToggle.checked ? 'dark' : 'light';
          document.documentElement.setAttribute('data-theme', theme);
          localStorage.setItem('theme', theme);
        });

        this.gradientColor1.addEventListener('input', () => {
          this.updateGradient(this.gradientColor1.value, this.gradientColor2.value);
          localStorage.setItem('gradientColor1', this.gradientColor1.value);
          localStorage.setItem('themePreset', 'custom');
          document.querySelectorAll('.preset-btn').forEach(b => b.classList.remove('active'));
        });

        this.gradientColor2.addEventListener('input', () => {
          this.updateGradient(this.gradientColor1.value, this.gradientColor2.value);
          localStorage.setItem('gradientColor2', this.gradientColor2.value);
          localStorage.setItem('themePreset', 'custom');
          document.querySelectorAll('.preset-btn').forEach(b => b.classList.remove('active'));
        });
      }

      updateGradient(color1, color2) {
        document.documentElement.style.setProperty('--primary-gradient-1', color1);
        document.documentElement.style.setProperty('--primary-gradient-2', color2);
      }
    }

    // Sidebar Manager
    class SidebarManager {
      constructor(userManager) {
        this.userManager = userManager;
        this.sidebar = document.getElementById('sidebar');
        this.overlay = document.getElementById('overlay');
        this.menuBtn = document.getElementById('menuBtn');
        this.closeBtn = document.getElementById('closeBtn');
        this.usernameInput = document.getElementById('usernameInput');
        this.saveUsernameBtn = document.getElementById('saveUsernameBtn');
        this.bioInput = document.getElementById('bioInput');
        this.saveBioBtn = document.getElementById('saveBioBtn');
        this.userIdDisplay = document.getElementById('userIdDisplay');
        this.profilePhotoInput = document.getElementById('profilePhotoInput');
        this.profilePhotoPreview = document.getElementById('profilePhotoPreview');
        this.init();
      }

      init() {
        // Set initial username
        this.usernameInput.value = this.userManager.username;
        this.userIdDisplay.textContent = this.userManager.userId;
        
        // Set initial bio
        const savedBio = localStorage.getItem('bio') || '';
        if (this.bioInput) {
          this.bioInput.value = savedBio;
        }
        
        // Set initial profile photo
        if (this.userManager.profilePhoto) {
          this.profilePhotoPreview.src = this.userManager.profilePhoto;
        }
        const previewContainer = this.profilePhotoPreview.parentElement;
        if (previewContainer) {
          previewContainer.setAttribute('data-initial', this.userManager.getInitial(this.userManager.username));
        }

        // Event listeners
        this.menuBtn.addEventListener('click', () => this.openSidebar());
        this.closeBtn.addEventListener('click', () => this.closeSidebar());
        this.overlay.addEventListener('click', () => this.closeSidebar());
        this.saveUsernameBtn.addEventListener('click', () => this.saveUsername());
        if (this.saveBioBtn) {
          this.saveBioBtn.addEventListener('click', () => this.saveBio());
        }
        this.profilePhotoInput.addEventListener('change', (e) => this.handlePhotoUpload(e));

        this.usernameInput.addEventListener('keypress', (e) => {
          if (e.key === 'Enter') {
            this.saveUsername();
          }
        });

        if (this.bioInput) {
          this.bioInput.addEventListener('keypress', (e) => {
            if (e.key === 'Enter') {
              this.saveBio();
            }
          });
        }
      }

      openSidebar() {
        this.sidebar.classList.add('active');
        this.overlay.classList.add('active');
        document.body.style.overflow = 'hidden';
      }

      closeSidebar() {
        this.sidebar.classList.remove('active');
        this.overlay.classList.remove('active');
        document.body.style.overflow = '';
      }

      saveUsername() {
        const newUsername = this.usernameInput.value.trim();
        if (this.userManager.updateUsername(newUsername)) {
          this.usernameInput.value = this.userManager.username;
          alert('Username updated successfully!');
        } else {
          alert('Please enter a valid username.');
        }
      }

      saveBio() {
        const bio = this.bioInput.value.trim();
        localStorage.setItem('bio', bio);
        alert('Bio updated successfully!');
      }

      async handlePhotoUpload(e) {
        const file = e.target.files[0];
        if (!file) return;

        if (!file.type.startsWith('image/')) {
          alert('Please select an image file.');
          return;
        }

        if (file.size > 2 * 1024 * 1024) { // 2MB limit
          alert('Image size should be less than 2MB.');
          return;
        }

        // Show preview immediately
        const reader = new FileReader();
        reader.onload = (event) => {
          this.profilePhotoPreview.src = event.target.result;
        };
        reader.readAsDataURL(file);

        // Convert to PNG if needed and upload
        try {
          // Create a canvas to convert to PNG
          const img = new Image();
          img.onload = async () => {
            const canvas = document.createElement('canvas');
            canvas.width = img.width;
            canvas.height = img.height;
            const ctx = canvas.getContext('2d');
            ctx.drawImage(img, 0, 0);
            
            canvas.toBlob(async (blob) => {
              if (await this.userManager.updateProfilePhoto(blob)) {
                // Update preview with the uploaded URL
                if (this.userManager.profilePhoto) {
                  this.profilePhotoPreview.src = this.userManager.profilePhoto;
                }
                alert('Profile photo updated successfully!');
              }
            }, 'image/png');
          };
          img.src = URL.createObjectURL(file);
        } catch (error) {
          console.error('Error processing image:', error);
          alert('Failed to process image. Please try again.');
        }
      }
    }

    // Reaction Popup Manager
    class ReactionPopupManager {
      constructor(chatManager) {
        this.chatManager = chatManager;
        this.reactionPopup = document.getElementById('reactionPopup');
        this.init();
      }

      init() {
        if (!this.reactionPopup) return;

        // Add click listeners to reaction options
        this.reactionPopup.querySelectorAll('.reaction-option').forEach(btn => {
          btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const reaction = btn.dataset.reaction;
            const messageId = this.reactionPopup.dataset.messageId;
            
            if (messageId) {
              this.chatManager.toggleReaction(messageId, reaction);
            }
            
            this.hidePopup();
          });
        });

        // Hide popup when clicking outside (but not on messages)
        document.addEventListener('click', (e) => {
          if (this.reactionPopup && this.reactionPopup.classList.contains('active')) {
            if (!this.reactionPopup.contains(e.target) && 
                !e.target.closest('.message') &&
                !e.target.closest('.reaction-option')) {
              this.hidePopup();
            }
          }
        });
      }

      hidePopup() {
        if (this.reactionPopup) {
          this.reactionPopup.classList.remove('active');
          delete this.reactionPopup.dataset.messageId;
        }
      }
    }

    // Emoji Picker Manager
    class EmojiPickerManager {
      constructor(chatManager) {
        this.chatManager = chatManager;
        this.emojiBtn = document.getElementById('emojiBtn');
        this.emojiPicker = document.getElementById('emojiPicker');
        this.messageInput = document.getElementById('messageInput');
        this.init();
      }

      init() {
        if (!this.emojiBtn || !this.emojiPicker) return;

        this.emojiBtn.addEventListener('click', () => {
          this.emojiPicker.classList.toggle('active');
        });

        // Close when clicking outside
        document.addEventListener('click', (e) => {
          if (!this.emojiPicker.contains(e.target) && 
              !this.emojiBtn.contains(e.target)) {
            this.emojiPicker.classList.remove('active');
          }
        });

        // Add emoji to input
        this.emojiPicker.querySelectorAll('.emoji-item').forEach(btn => {
          btn.addEventListener('click', () => {
            const emoji = btn.dataset.emoji;
            const cursorPos = this.messageInput.selectionStart;
            const textBefore = this.messageInput.value.substring(0, cursorPos);
            const textAfter = this.messageInput.value.substring(cursorPos);
            this.messageInput.value = textBefore + emoji + textAfter;
            this.messageInput.focus();
            this.messageInput.setSelectionRange(cursorPos + emoji.length, cursorPos + emoji.length);
          });
        });
      }
    }

    // Initialize App (wait for userManager to be ready)
    const userManager = new UserManager();
    userManager.init().then(() => {
      const chatManager = new ChatManager(userManager);
      const activeUsersManager = new ActiveUsersManager(userManager);
      const themeManager = new ThemeManager();
      const sidebarManager = new SidebarManager(userManager);
      const reactionPopupManager = new ReactionPopupManager(chatManager);
      const emojiPickerManager = new EmojiPickerManager(chatManager);

      // Make managers available globally for debugging
      window.chatApp = {
        userManager,
        chatManager,
        activeUsersManager,
        themeManager,
        sidebarManager,
        reactionPopupManager,
        emojiPickerManager
      };
    });
  };

  initApp();
});

