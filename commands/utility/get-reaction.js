const { SlashCommandBuilder, EmbedBuilder, PermissionFlagsBits } = require('discord.js');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('getreactions')
        .setDescription('Get all usernames of people who reacted to a message')
        .addStringOption(option =>
            option.setName('message_id')
                .setDescription('The message ID')
                .setRequired(true))
        .addChannelOption(option =>
            option.setName('channel')
                .setDescription('The channel where the message is located (optional)')
                .setRequired(false))
        .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),

    async execute(interaction) {
        // Check if user has administrator permission
        if (!interaction.member.permissions.has(PermissionFlagsBits.Administrator)) {
            return await interaction.reply({
                content: '❌ You need administrator permissions to use this command.',
                ephemeral: true
            });
        }

        await interaction.deferReply({ ephemeral: true });

        try {
            const messageId = interaction.options.getString('message_id');
            const channel = interaction.options.getChannel('channel') || interaction.channel;

            // Check if the channel is a text-based channel
            if (!channel.isTextBased()) {
                return await interaction.editReply('❌ The specified channel is not a text channel.');
            }

            // Fetch the message
            const message = await channel.messages.fetch(messageId);

            if (!message) {
                return await interaction.editReply('❌ Message not found. Please check the message ID and channel.');
            }

            // Check if there are any reactions
            if (message.reactions.cache.size === 0) {
                return await interaction.editReply('ℹ️ This message has no reactions.');
            }

            // Collect all users who reacted
            const reactionsData = [];
            
            for (const reaction of message.reactions.cache.values()) {
                // Fetch all users for this reaction
                const users = await reaction.users.fetch();
                
                const userList = users
                    .filter(user => !user.bot) // Exclude bots (optional)
                    .map(user => user.username)
                    .join('\n');

                if (userList) {
                    reactionsData.push({
                        emoji: reaction.emoji.toString(),
                        count: users.filter(u => !u.bot).size,
                        users: userList
                    });
                }
            }

            if (reactionsData.length === 0) {
                return await interaction.editReply('ℹ️ No users (excluding bots) have reacted to this message.');
            }

            // Create an embed with the results
            const embed = new EmbedBuilder()
                .setColor('#5865F2')
                .setTitle('📊 Message Reactions')
                .setDescription(`[Jump to message](${message.url})`)
                .setTimestamp();

            // Add a field for each reaction type
            for (const data of reactionsData) {
                embed.addFields({
                    name: `${data.emoji} (${data.count} user${data.count > 1 ? 's' : ''})`,
                    value: data.users.length > 1024 ? data.users.substring(0, 1021) + '...' : data.users,
                    inline: false
                });
            }

            // Calculate total unique users
            const allUsers = new Set();
            for (const reaction of message.reactions.cache.values()) {
                const users = await reaction.users.fetch();
                users.filter(u => !u.bot).forEach(u => allUsers.add(u.username));
            }

            embed.setFooter({ text: `Total: ${allUsers.size} unique user(s)` });

            await interaction.editReply({ embeds: [embed] });

        } catch (error) {
            console.error('Error fetching reactions:', error);
            
            let errorMessage = '❌ An error occurred while fetching reactions.';
            
            if (error.code === 10008) {
                errorMessage = '❌ Message not found. Please check that the ID is correct.';
            } else if (error.code === 50001) {
                errorMessage = '❌ I don\'t have access to this channel.';
            } else if (error.code === 50013) {
                errorMessage = '❌ I don\'t have the necessary permissions to read this message.';
            }

            await interaction.editReply(errorMessage);
        }
    },
};