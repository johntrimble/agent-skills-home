# Sourced by /etc/bash.bashrc, for interactive shells only.

# HISTFILE (set in the image environment) is on the persist volume. Append
# after every command, so history survives a container that's killed, not
# just one whose shells exit cleanly.
shopt -s histappend
HISTSIZE=10000
HISTFILESIZE=100000
PROMPT_COMMAND="history -a${PROMPT_COMMAND:+; $PROMPT_COMMAND}"

# Show dev-init problems where they will be seen.
if [ -d /tmp/devbase ]; then
    if [ ! -e /tmp/devbase/done ]; then
        printf '\033[33mdevbase: dev-init is still running (tail -f /tmp/devbase/log)\033[0m\n'
    elif [ -s /tmp/devbase/status ]; then
        printf '\033[33m%s\033[0m\n' "$(sed 's/^/devbase: /' /tmp/devbase/status)" \
            'devbase: details in /tmp/devbase/log'
    fi
fi
