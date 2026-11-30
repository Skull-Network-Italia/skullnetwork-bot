module.exports = async function handleWelcome(member) {
    const welcomeMessage = `

━━━━━━━━━━━━━━━━━━━━

👋 **Welcome to Skull Network Italia**  
━━━━━━━━━━━━━━━━━━━━

Hi **${member.user.username}**,  
we're truly pleased to welcome you to our **multigaming community**.  
Here you’ll find a space built on respect, collaboration, and a shared love for gaming. Whether you're a veteran or a newcomer, your presence is valued.

📌 We invite you to:
• Carefully read the rules in **#rules**  
• Introduce yourself in **#introductions**  
• Personalize your Discord profile and select your roles if available

Our staff is always available for any questions or support.

We wish you a great experience.  
Welcome to the family. 💀
━━━━━━━━━━━━━━━━━━━━
`;

    try {
        await member.send(welcomeMessage);
        console.log(`✅ Messaggio di benvenuto inviato a ${member.user.tag}`);
    } catch (error) {
        console.error(`❌ Errore nell'invio del messaggio di benvenuto a ${member.user.tag}:`, error.message);
    }
};
